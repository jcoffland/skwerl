# Automation Clips

**All five phases are built**, and the editor has been through several rounds in
the browser (2026-09-19/20).  Every session's findings are logged below, newest
sections last; **Build order** at the end says what each phase covered.

Where it stands:

 - The engine, the upgrade and the file format are settled and covered by
   `test/automation.js`.  The A/B suite has no Automation graph in it, so that
   suite says nothing about this -- the unit tests carry it alone.
 - The lane stack and the clip editor both work and have been used.
 - **Open:** a band select that takes CLIPS rather than points, so Cut, Copy and
   Delete act on more than one; and the clip editor does not open zoomed to the
   play region.
 - **Watch out for:** the wheel now ZOOMS in every view that owns its zoom
   (Curve, Map, transfer curves, harmonics), and wheel-panning is gone from
   them; those views also reserve 9px at the bottom and right for scrollbars
   whether or not one is showing.

An Automation lane stops being one curve and becomes a stretch of the
arrangement that curve **clips** live on: several to a lane, never overlapping,
each with a length of its own, dragged along the lane and between lanes,
extended by the mouse at either end, repeating when extended past the curve they
hold.  Gaps between them hold the last value out; before the first clip a lane
puts out zero.

The word `clip` already means an audio take elsewhere in the app (see
Long_Clips.md, `ui/clipSource.js`).  A curve clip is a different object entirely
and shares no code with it; the two never meet in one file.


## What this fixes

Today a lane holds `{points, bars}` and `bars` is doing two jobs: how long the
shape is, and how far along the lane it can be drawn.  Those pull in opposite
directions, so `AutomationEditor.extendLanes` grows every lane shorter than the
song to the song's length the moment the editor is opened -- which is to say it
overwrites the length the user set, rescaling the points to compensate.  Set a
lane to 4 bars in a 64-bar song, close the panel, open it again: the lane is 64
bars and saving it to the library writes 64.

With clips the two jobs are two fields on two objects.  A clip's `len` is how
far it runs on the lane; the curve's `bars` is how long the shape is.  Neither
is ever touched by the song's length, so the whole extend-on-open mechanism goes
away rather than being made more careful.


## The data

Per lane, a list of clips sorted by start and guaranteed not to overlap:

```js
config.data = {
  lanes, labels, snap, snapDiv, laneH,     // unchanged
  clips: [                                 // one list per lane
    [{at, len, off, name, points, bars}, ...],
    ...
  ],
}
```

 - `at`   where the clip starts on the lane, in bars from the song's start
 - `len`  how far it runs, in bars
 - `off`  where in the curve the clip starts, in bars.  Default 0, omitted when 0
 - `span` how much of the curve PLAYS before it starts over, in bars.  Absent is
   all of it.  This is the play REGION, and it is a window into the shape rather
   than the shape itself: moving it changes what is heard and touches neither
   the curve nor the clip's length (Joseph, 2026-09-19)
 - `bars` the curve's own length, and therefore the repeat period
 - `points` the shape, `t` over 0..1 of `bars` -- exactly what a curve is today
 - `name` optional; what a clip is called, and what a dropped library file names it

All four lengths are in bars and may be fractional.  Bars means beats, for the
same reason the current lane does: beats are what the transport counts whatever
the song's end is measured in (see `audio/Automation.js`).

`points` and `bars` together are precisely the contents of a `.skwerl-curve`
file, so the library format does not change and a clip's curve saves and loads
through the existing path.


### Why `off` exists

Dragging a clip's **left** edge outward has to say where the curve inside it
stays.  Anchored: the shape keeps its place in time and dragging left exposes
the repetition before it -- which needs somewhere to record that the clip no
longer starts at the curve's beginning, and that is `off`.  The alternative,
letting the content move with the edge, needs no field but re-phases every
repeat boundary in the clip while the edge is being dragged, so the shape
appears to slide out from under the pointer.  Anchored it is; it is also what
every DAW does.

`off` is not clamped to `0..bars`.  It is used modulo the period, and keeping it
raw means dragging the left edge out and back returns the clip to where it was
instead of to a wrapped copy of itself.


## What a lane puts out

At song position `x` (in bars), for the lane's clip list:

 - the clip covering `x` -- `at <= x < at + len` -- puts out
   `curve(mod(x - at + off, bars) / bars)`
 - in a gap, the **previous** clip's value at its own end
 - before the first clip, or on a lane with no clips at all, zero

Evaluated, never latched.  A held value that was accumulated as playback went
past would have to be reset on a seek, would be wrong after a loop jump, and
would make an offline render depend on how it was reached; read as a function of
position, all three are the same answer.

A clip's end value is `curve(p ? p / bars : 1)` where `p = mod(len + off, bars)`
-- the limit as the clip's end is approached from inside it.  The `p ? : 1` is
not decoration: a clip exactly one period long lands on `mod` 0, and taking that
literally would hold the curve's *first* value through the following gap instead
of its last.  Precomputed per clip when the config changes.

Within a clip, the value does jump at each repeat boundary when the curve's ends
do not meet.  That is what repeating a shape means, and the dashed line drawn at
every boundary is where to look for it.


## Upgrading

`curves: [{points, bars}]` becomes `clips: [[{at: 0, len: bars, points, bars}]]`
-- one clip per lane, starting at zero, as long as the curve.  Lossless and
silent: the old lane held its last value past its end, and so does the new clip
by way of the gap rule.  In `engine/upgrade.js`, which is the one place a loaded
file is upgraded.

Deleted with it: `transport.extendLane`, `AutomationEditor.extendLanes`, and the
`mounted`/`songBars` calls into it.  Nothing derives a clip's length from the
song any more.

`transport.fixLaneBars` STAYS, against the first draft of this plan.  It fills in
the `bars` an ancient lane never had, from the song it was saved with, and the
conversion needs that answer before it can make a clip of that length -- so it
runs first, from `upgradeProject`, which is the one upgrade that knows the song.
`fixLaneClips` then converts whatever it left.


## engine/clips.js

The arithmetic is shared by the worker and the editor and is worth testing in
Node on its own, so it lives in one module of pure functions:

```js
valueAt(clips, x, ends)        // the lane's output at x, per the rules above
endValues(clips)               // one held value per clip, for the gaps
clipAt(clips, x)               // index of the clip covering x, or -1
phaseOf(clip, x)               // how far through its curve, 0..1, repeats and all
spanTo(clip, at, len)          // placed and re-phased: the primitive
edgeTo(clip, side, x)          // one edge moved to x, either direction
trimTo(clip, start, end)       // restricted to [start, end); shrinks only
place(clips, clip)             // insert, overwriting what it lands on
roomAt(clips, x, want)         // what a NEW clip may take, which never overwrites
```

`spanTo` is the single piece of that arithmetic and the other two are it:
placing a clip carries its content origin with it, `at += d` taking `off += d`
along.  `edgeTo` is the gesture -- dragging the left edge inward trims and
outward reveals the repetition before the clip, which is one operation and not
two, so `trimTo` (an intersection, and so shrink-only) could not serve as the
primitive.  `off` is never reduced modulo the period: kept raw, an edge dragged
out and back returns the clip to what it was rather than to a wrapped copy.


### Overwriting

A clip moved, pasted or dropped onto occupied lane **overwrites**, as it does in
Bitwig and Live.  For each clip already on the target lane, against the landing
span:

 - wholly covered -- deleted
 - overlapped on its right -- shortened
 - overlapped on its left -- `trimTo` from the landing clip's end
 - landing span wholly inside it -- **split in two**, the right half keeping its
   phase through `off`

Clamping into the nearest gap instead was the other candidate, and is safer --
nothing is ever lost -- but it makes a drag land somewhere other than where it
was let go, which is worse to work with than an undo away.

The one exception is **creating** a clip, which never overwrites: it takes the
space up to the next clip and no more (see below).  Making something new is not
a reason to destroy something that exists.


## The engine

`audio/Automation.js`:

 - `onEdit` builds, per lane, the sorted clip list, its sorted points, and
   `endValues`.  A lane past the count is not built, as now.
 - `process` finds the covering clip once per block and re-looks-up only when
   the position crosses that clip's end.  Boundaries are rare; a per-sample
   search would be a binary search 128 times a block to answer the same
   question.
 - `stripLists` moves from `['curves']` to `['clips']`, blank `[]`, so inserting
   and deleting a lane still carries the right rows with it (see
   `engine/strips.js`).

`config.data.clips` is what crosses to the worker, so clip records must stay
plain JSON -- no Vue proxies, the usual trap.


## The view

A clip is nearly what `ui/LaneView.vue` already calls a lane: a shape with its
own slice of the shared axis.  Three changes make it one, and no fourth view is
needed:

 1. **A `lanes[]` entry gains `row` and `span`** -- which row it draws in, and
    its x-range within that row in window units.  Everything index-keyed inside
    the view keeps working unchanged: the selection is still `{lane, index}`,
    `change` still emits per entry, band select still walks entries.  The host
    maps entry to (lane, clip).  The existing callers -- wavetable, transfer
    curve, harmonics -- pass one full-row entry per row and see no difference.
 2. **`Lane` in `ui/curveLane.js` gains a repeat period.**  `tOf(x)` wraps
    instead of clamping, and the painter draws the polyline once per repetition.
    One entry per clip, not one per repetition: the repetitions are the same
    points and editing any of them is editing that one shape.
 3. **Clip chrome in `ui/curvePaint.js`**: the clip's frame, a name strip along
    its top, a dashed vertical line at each repeat boundary, and gap fill drawn
    at the value the gap is holding -- so a gap reads as what it does rather
    than as empty lane.

The row's whole width is still the song.  A clip is drawn where it is on the
timeline, which is the thing the current editor cannot show at all.


### Gestures

Inside a clip, the curve gestures are exactly what they are today.  The clip
itself is worked on through its chrome:

 - **name strip** -- press to select, drag to move.  Snapped to the grid, and
    across lanes by dragging into another row.  Ctrl-drag copies (the same
    modifier the grid uses).
 - **left and right edges** -- trim, and past the curve's own length the clip
    repeats.  Both edges stop at the neighbour; a drag *past* a neighbour
    overwrites it.
 - **body** -- points, as now.  A press in a clip also makes it the selected
    clip, since that is what the toolbar's Open, Save and `bars` act on.
 - **empty lane space** -- band select over clips, double-click to make one.

Double-click means the same thing at both levels and never ambiguously: inside a
clip on empty curve space it writes a **point**, outside every clip it makes a
**clip**.  Creation is the double-click on this surface as of 2026-09-19 (see
Mouse_Input.md), which is what leaves the plain drag free to band -- and a band
over clips is the gesture the whole of Cut, Copy and Delete hangs off.

Clip selection and point selection are exclusive: picking a clip clears the
picked points and the other way round, so Delete never has to guess which of
the two it means.


### Snapping

Positioning and resizing a clip both snap, to the editor's current snap
division, and **Alt** turns it off for the gesture -- the same key, meaning the
same thing, as everywhere else in the app (`pointer.freeform`, see
Mouse_Input.md).  It is the same division the points inside a clip snap to;
there is one setting on the toolbar and it governs both.

A clip snaps to the **edges of other clips as well as to the grid, and across
every lane, not just its own** -- nearest target wins.  Lining a clip up with
one on another lane is most of what positioning it is for, and at any zoom where
a bar is a few pixels wide it cannot be done by eye.  The edges that count are
both of every clip's, and both of the dragged clip's: a move snaps whichever of
its own two ends is nearer a target, so a clip can be butted up against a
neighbour from either side.

Vertically there is no snap to speak of -- a drag between rows lands in exactly
one lane, the one under the pointer, and never half in two.

Repeat boundaries inside a clip are not snap targets.  They are a consequence of
`bars`, so a clip whose length is snapped to them can never be trimmed to
anything else.


### Making one

Double-click on empty lane space makes a one-bar clip, flat, trimmed to the gap
it is made in -- shorter where the next clip is nearer than a bar, and not made
at all where there is less than 1/64 bar of room.  Flat at the value the lane is
holding there, which is zero on an empty lane: a new clip should not jump the
output on the way in.

(That last is the recommendation carried over from the design question rather
than something settled; flat at zero everywhere is a one-line change.)


### Context menu

Right-click on a clip opens its menu: **Open** a curve into it, **Save** it to
the library, Cut, Copy, Delete, Rename.  On empty lane space: Paste here, New
clip.

The wrinkle: right-click in a lane view currently **deletes the point under the
pointer**, with no menu at all (`LaneView.onContext`).  That gesture stays --
over a point or a bend handle the right-click still removes it, and the menu
opens everywhere else.


### Clipboard

Through the system clipboard's own events, the way the grid copies components
(`components/Grid.vue`, `engine/Clipboard.js`) -- which is what reaches the
clipboard without a permission prompt and what lets a copy outlive the project
it came from.  A second payload key beside `skwerl-clip`, holding the clips with
their starts relative to the earliest and their lanes relative to the topmost,
so a multi-lane copy keeps its shape.  Paste lands at the pointer, on the lane
under it, overwriting.

`Grid.parseClip` will not mistake one for components and vice versa: different
key, and `isClip` requires components.


## Media

`mediaHolder` needs nothing new.  The editor's `ui` becomes
`{data: ['clips', lane], index: clip}`, which `uiElement.elPath` already
resolves -- a `data` array plus a trailing index -- so Open, Save, audition and
drop all address the selected clip through the existing machinery.

 - **Open / Save** act on the selected clip.  Saving writes that curve's own
   `{points, bars}`, which is the bug this document opens with.
 - **Loading into an existing clip** replaces `points` and `bars` and leaves
   `at` and `len` alone: the clip keeps the length it was dragged to, and the
   number of repetitions in it changes.
 - **Dropping a library curve on empty lane space** makes a clip at the drop x,
   one curve long, named for the file.  Dropping several still fills forward
   across lanes, as it does now.  *(Gone 2026-09-29: a load is one item into
   the element it lands on, and several dropped on a Lanes lane are placed end
   to end along it -- see LanesEditor.onMedia.)*
 - `mediaAlso` names the **clip** instead of the lane.

The face element (`ui/Curve.vue`, the small lane drawn on the component in the
grid) draws the clips and keeps its point editing.  Clip gestures are the
panel's; there is no room for a name strip on half a cell.


## The toolbar

`bars` stays, and stays the **curve's** own length -- typing in it stretches the
shape over the new time, as it does today -- but it now reads and writes the
selected clip.  The clip's `len` gets no field: the right edge is how a clip
gets longer.  `Reset lane` becomes `Reset clip`; `Delete lane` is unchanged.


## Tests

`test/automation.js` already exists and grows; against `engine/clips.js`
directly:

 - a clip covering the position, evaluated at the right phase
 - the gap holding the previous clip's **end** value, including the
   exact-multiple case where naive `mod` returns the first value instead
 - zero before the first clip and on an empty lane
 - `len` past `bars` repeating, with a partial last repetition
 - `off` anchoring the phase across a left trim, and trim-left-then-right
   returning the original
 - `place` overwriting: covered, overlapped either side, and the split
 - evaluating forward through a lane versus jumping to each position (a seek
   must not be able to change the answer)


## What the first browser session found (2026-09-19)

Fixed:

 - **A move went through the trim primitive**, so every move re-phased the shape
   and a clip carried off the front of the arrangement came back shifted.  A
   move is `moveTo` now and does not touch `off` at all; the phase belongs to
   the clip.  Neither a move nor a left-edge drag can cross zero.
 - **The drag snapped the pointer, not the clip.**  It snapped both the grab
   position and the target and took the difference, which preserves the grab
   offset -- so a clip landed exactly as far off the grid as it was picked up.
 - **`bars` dragged `len` with it**, a phase-1 compromise that should have gone
   when edges became draggable.  It left no way to set the curve's own length,
   which is the one thing that makes a clip repeat.

All seven are now done (2026-09-19); what each turned out to be:

 1. **The flash-back** was the commit round trip, as expected.  A committed
    placement is held in `pendClip` until the host hands over a different
    `lanes` -- keyed on the ARRAY, not the entry index, because a move can split
    a neighbour and the index that comes back is not the one that went out.
 2. **The menu was empty because `clipMenu` was a METHOD**, so `:menu` was bound
    to a function and the list rendered nothing.  `select` also hands over the
    ITEM, not its name.
 3. **Cursors** come off the same hit test the press uses.
 4. **The header moved into the row gap** (`headerOf`), which is not part of any
    lane's axis -- so the points cannot reach it and it is always safe to grab.
    The gap went from 4px to 16px to be a header rather than a separator.
 5. **The tools are the roll's own list**, `CLIP_MODES` beside `MODES` in
    ui/rollTools.js, same digits and same glyphs.  `time` is kept rather than
    dropped: a tool's PLACE in the list is the digit that picks it, so a hole
    would move every tool after it and the two editors would answer different
    keys for the same verb.
 6. **`.skwerl-auto`** holds a whole stack, under the `curve` kind beside the
    single curves -- the same arrangement `.skwerl-wt` and `.wav` have.  A curve
    opened into a lane becomes a GHOST that follows the pointer, snapping, until
    a click puts it down; a file has no drop position, and a drag from the
    library still lands where it is dropped.
 7. **The window is an editor pref**, settled 400ms after it stops moving so a
    drag does not write one per pointer event.

The originals, for the record:

 1. **The committed placement flashes back** to where it was for a frame after a
    move or a trim.  Same cause as the flash the points had: the commit is a
    worker round trip and the prop still holds the old span.  It wants the
    `pending` treatment `settled()` already gives shapes -- held until the host
    echoes the new placement back (see ui/LaneView.echoed).
 2. **The context menu comes up empty.**  Not diagnosed.
 3. **No cursor on the grips.**  A resize edge and the move strip should say so
    on hover, which means a `cursor` on the canvas from the hit test.
 4. **The header belongs in the gap between lanes**, not over the plot: then the
    points never reach into it and it is always safe to grab.  That makes the
    row's own gap the clip's chrome, which is a layout change in `Rows`.
 5. **A tool menu like the roll's** -- same keys, same icons, same verbs, acting
    on clips (see ui/rollTools.js).
 6. **Save the whole Automation**, and **Load** either a whole one or a single
    clip.  A loaded clip follows the pointer, snapping, until a click puts it
    down -- which is a placement mode the view does not have yet.
 7. **The panel should keep its zoom and pan** between visits, as an editor pref
    that never reaches the undo stack (see `setPref`).


## The second browser session (2026-09-19)

Fixed:

 - **The crash on every clip press.**  `const e = this.entryOf(li)` SHADOWED the
   event, so `capture(e)` was handed an entry object and `setPointerCapture`
   threw.  One bug, two symptoms: the capture never happened, which is also why
   a release outside the view left the gesture running.
 - **A resize drew the shape shrinking** until the release.  `repeat` came from
   the prop, so a drag from exactly-one-pass to repeating did not start
   repeating until the commit; it is derived from the AXIS now, which is where
   the fact actually lives.
 - **Alt is read per MOVE**, not settled at the press, so the snap goes off and
   on mid-drag.
 - **Save on the bar writes the whole stack** and the clip's own Save is in its
   menu, which is the way round it should have been.  Flatten moved to the menu;
   the `bars` field is gone, the curve's length coming from the draw and from
   the repeat boundary instead.
 - **A saved stack previewed as a diagonal line**: two files live under the
   `curve` kind and `mediaPreview` read both as curves, so a file with no
   `points` rendered as the identity.  It has its own preview now -- the lanes
   stacked, and where the clips sit on each.

Then fixed in the same session:

 - **Selection is the grid's**, and clips are objects on a surface exactly as
   components are: a plain press takes what is under it, Ctrl toggles, a press
   inside the selection leaves it alone so a drag moves the group, and empty
   space clears it.  A move carries every selected clip by one delta -- taken
   off their lanes before any is put back, or a group overlapping itself would
   overwrite its own members.  Delete, Cut and Copy all act on the selection.
 - **Cursors are per TOOL and only over a clip.**  They came from `clipHit`,
   which falls back to the row's first entry -- so the move cursor showed over
   empty lane and a drag there moved whichever clip was selected.
 - **Draw drags a range out**; a click with no travel still gets a bar.
 - **Cut shows its line** before the click, snapped or not.
 - **Time sizes a clip from its edges, and its repeat boundary sets `bars`** --
   which is where the curve's own length went when the toolbar field left.
 - **A curve opened into a clip arrives a BAR long** where the file says
   nothing.  It was taking the song's length, which is hundreds of bars.
 - **Edit** in the menu puts that one clip's curve in the whole panel, Bezier
   handles and all, with a way back to the lanes.

 - **An Automation deleted and undeleted lost its undo stack.**  A session's
   stack is only valid for the document it was made against, and the key saying
   which was written at UNMOUNT alone -- but a delete deep-copies the config
   where it stands (`CompGraphHistory.onDelComponent`), so the copy carried the
   stamp of the PREVIOUS close.  Restoring it handed the mount guard a stack
   that looked stale and it threw every step away.

   It is stamped when the document SETTLES now -- a watcher on `docStamp`, which
   is the moment the worker's echo lands and the only moment the stamp can be
   taken at all (an edit is applied through the worker, which is why it was late
   in the first place).  Only for a session that has edited something: an
   untouched stack whose document moved from outside is exactly what the guard
   is for.  In `ui/docEditor.js`, so the same latent bug is fixed for the roll,
   the beat seq, the frame editor and the wave editor.

 - Selection: Ctrl to toggle, several clips at once, across lanes, by the grid's
   rules.  What is there now is one clip and it behaves badly across lanes.
 - Cursors per TOOL: the grips advertise themselves whatever tool is up, so Draw
   shows a resize cursor and then makes a clip.
 - Hovering nothing shows the move cursor, and a drag there moves the selected
   clip; only a clip under the pointer should move.
 - Draw should drag out a RANGE rather than place a bar; Cut should show the
   line it would cut on; Time should size a clip from its edges and drag the
   repeat boundary.
 - An Automation deleted and undeleted loses its undo stack.
 - A curve opened into a clip arrives with an arbitrary length.
 - **Edit** in the clip menu, opening a curve editor on that clip in the bottom
   panel.


## The third browser session (2026-09-19)

 - **The curve editor is its own VIEW**, `components/ClipEditor.vue`, and the
   panel shows one or the other (`ui/panels/Automation.vue`).  It was a mode of
   the stack, which left every Automation control on a toolbar with no lanes
   under it.  Its own bar carries what a curve wants -- the two lengths, a
   working snap and grid, its own zoom -- and the time axis reads in BARS of the
   curve rather than as a fraction of nothing (`paintLabels` takes a `timeFmt`).
   Panels are keyed per COMPONENT by design, so this is two views in one panel
   and not two panels.
 - **The repeat boundary means two things**, and the tool says which: Pointer
   changes the curve's length and leaves the points, Time scales the clip and
   the points with it.  Shift swaps them.
 - **Points inside a repetition are grabbable.**  Every hit test walks the
   visible repetitions now -- a repeated shape is ONE shape drawn several times,
   so a point in the third copy is the same point, and moving it moves all of
   them because there is only one.
 - **`.skwerl-auto` was never registered.**  The kinds table is in
   `engine/mediaKinds.js` and the edit that was supposed to add the extension
   went into `MediaRegistry.js`, where `str.replace` found nothing and said
   nothing.  That is why the file would not load.
 - **Chop to size** bakes what a clip SHOWS into its curve -- repeats included,
   trimmed ends discarded -- and cannot change a note of what the lane plays,
   which is what the test asserts.
 - Ctrl-drag copies a clip and the selection with it; Draw ignores the grips, so
   dragging from a clip's edge draws over it; the ghost carries the actual
   shape; Erase, Draw and Cut have their own cursors (`ui/toolCursor.js`); and
   Flatten is **Clear**.


## The fourth browser session (2026-09-19)

 - **`chopTo` was never imported.**  Four edits this session were applied by
   string anchor and silently matched nothing -- `visibleEntries`, the kinds
   table, this import, and the ghost's units.  Every replace asserts its anchor
   now, and `test/tools` aside there are two scratch checks worth keeping in
   mind: every `this.x()` against what a file declares, and every named import
   against what the module exports.  A Vue build catches neither.
 - **A saved stack was written as `.skwerl-curve`.**  The dialog names a file
   from the KIND's first extension, and a kind can hold more than one file, so
   `saveMediaTo` puts the SPEC's own extension on -- which is what the file
   actually is.  Loading now also recognizes a stack by its CONTENT, so one
   written before this still opens.
 - **The repeat line has one meaning again**: it sets the curve's length and
   never scales the clip.  Under Time with Shift it was doing both -- resizing
   the points AND moving the edge -- which is two edits from one drag.
 - **A clip repeats when its slice CROSSES a boundary**, not when it is longer
   than its curve: one started part-way in (`off`) reaches the next boundary
   before it is a whole curve long, and drew neither the line nor the points
   past it until it was.
 - **The gap lines are derived in the VIEW** from the live entries, so they
   follow a drag instead of waiting for the commit.
 - **A Ctrl-drag draws both** -- the originals stay where they are and the
   copies follow the pointer.
 - **The cursors were double-encoded**: `%23` written by hand and then run
   through `encodeURIComponent` gives `%2523`, which is not a colour, so there
   was no cursor at all.
 - The ghost's length is in window units (it was in bars, so it drew as wide as
   the bar count), and the clip editor gained the clip's start and tighter
   margins so it is usable at the 80px floor.


## The fifth browser session (2026-09-19)

 - **The repeat line moves the clip's END**, taken literally this time, and
   RELATIVELY: the end travels by however far the pointer does.  It is not at
   the end, so an absolute drag jumped the edge to the pointer the moment the
   gesture began -- and setting the curve's length there instead scaled the
   shape, which is the thing it must not do.
 - **Chop dropped the curvature from segments it was not cutting.**  The first
   point of each stretch was synthesized bare; where it lands exactly on a
   source point -- every stretch of a clip that was never trimmed -- that point
   comes over whole, bend and all.
 - **The save dialog offers the two curve forms**, so the name it puts up and
   the overwrite it warns about are the file that will be written.  Forcing the
   extension afterwards was right about the bytes and wrong about the warning.
 - A ghost and a Ctrl-dragged copy carry the clip HEADER, and a clip saved from
   the curve editor is called what the clip is called, or `unnamed`.


## The curve editor's markers (2026-09-19)

Four, and the numbers they used to be are gone from the toolbar (Joseph): a
length is a place on a ruler, and typing one into a field beside the picture is
the wrong instrument for it.

 - **Gold, the CURVE**: where it begins and ends.  The two of them ARE its
   length, so sliding either changes `bars` -- and the start one moves `off`
   with it, since `off` is measured from the curve's origin.  Whichever end is
   not being dragged stays exactly where it is, which is the property worth
   checking and the one an implementation gets wrong.
 - **Cyan, the CLIP**: the part of the curve it plays, which is the same left
   and right edge it has on the lane -- so both go through `edgeTo` and behave
   identically in the two places.

Each flag points INTO what it bounds.  They snap to the SONG's bars and not the
clip's: a clip sitting at 4.5 has its own bar lines half a bar out from the
arrangement's, and a marker landing on those would be on nothing.

The axis is the whole EXTENT -- the curve and the clip, whichever reaches
further either way, plus a margin to grab a marker on the edge -- rather than
the curve's own 0..1.  A shape that does not fill its clip, or runs past it, is
then drawn where it actually falls.

What is NOT done: the view does not open zoomed to the region.  It shows the
extent, which is the same thing wherever a clip covers most of its curve and
not where it repeats many times over.


## The markers, settled (2026-09-19)

TWO, not four (Joseph): the clip's own edges are on the LANE, and a second pair
for them in the curve editor was two ways to say one thing -- moving one of them
appeared to move the other pair.  What is left bounds the **repeat range** --
where the curve begins and ends in the clip's time -- and neither of them
touches the clip's size.

They snap to the toolbar's DIVISION, not to whole bars, which is the whole point
of having one.

Beside them, two things a marker cannot do: **2x** lays the curve after itself
in twice the time -- what it plays is unchanged, and the boundary moves out to
make room -- and **Scale** takes a factor, scaling the range and the shape
together while the clip stays the size it is.


## The stale inverse (2026-09-19)

Undoing a chop undid the edit before it as well.  An edit is applied through the
WORKER, so `config.data` still holds the previous value for a frame or more --
and every editor here captures its inverse by reading that.  Two edits made back
to back therefore share one `prev`, and undoing the second restores the state
before the FIRST.

`AutomationEditor.bag` keeps what it wrote until the config catches up, and
returns that instead.  Retired by the echo arriving, so there is no watcher and
nothing to leak if an edit never lands -- the same shape as `LaneView.settled`,
which solves it for point arrays.

It is not chop's bug; chop is just the edit most often made right after another
one.  Every `laneSet` caller had it.


## A note on how three of these bugs got in

An edit applied by string anchor that matches NOTHING writes nothing and reports
success.  Four landed that way this week (`visibleEntries`, the kinds table, the
`chopTo` import, the ghost's units), and each was found by the user rather than
by a build: a Vue component resolves its own names at RUNTIME, so neither the
bundler nor the type checker has an opinion.

Anchors are asserted now.  The fifth one is the lesson after that: a script that
asserts LATE aborts having already computed the earlier changes, and writes
none of them -- so the four-marker curve editor was reported as fixed while the
file still held all four.  An aborted script means re-checking everything it was
meant to do, not just the line that failed.


## The curve editor, settled (2026-09-19)

 - **The axis is the CURVE, edge to edge.**  It used to span the clip as well,
   padded -- a band of dead space at each end, and a view that DEPENDED on the
   markers, so moving one slid the whole picture under the pointer.  The region
   is a window inside the curve, so the curve is the whole subject and the axis
   is fixed at 0..1.
 - **The flags live in a gutter above the plot**, not over it: over the curve
   they sit exactly where a point near the top of the shape does.  A host that
   wants markers leaves `MARK_H` of top margin for them.

   The grab is the flag AND the line, the line yielding to a point where the two
   overlap -- the flag alone made the marker feel stuck, since the line is where
   the eye goes.  The overlay's damage rect has to reach up into the gutter or a
   dragged marker leaves a trail of flags behind it.
 - **A marker cannot cross one of the opposite side**, clamped while DRAGGING.
   Clamping it on the commit instead drew it where the host would not put it and
   it snapped back on release.
 - **Markers snap to the grid that is DRAWN** -- `gridDiv` divisions of the
   shape, which is what the points snap to and what this view draws (it has no
   bar lines of its own).  Snapping them to a note division in bars instead put
   them between the lines everywhere but the two ends.
 - The cursors are lucide's own geometry, path for path, rather than hand-drawn
   approximations of it -- the pointer and the button it came from have to be
   the same picture (`ui/toolCursor.js`).


## Three things that were one thing (2026-09-19)

The marker flashing back on release is the FOURTH time this shape has appeared:
a committed value, a worker round trip, and a prop that still says the old
thing until the echo lands.  Points had it (`pending`/`settled`), clip placement
had it (`pendClip`), the undo inverse had it (`bag`'s pending write), and now
markers do (`pendMark`).  Every one is the same rule -- hold what was committed
until the prop is handed over again -- and every one had to be written
separately because they are different kinds of value in different places.

Worth remembering next time something "snaps back": it is not the gesture, it
is the round trip.

Two more, both of them pre-existing and only visible here:

 - **`LaneView.valueText` returned a FORMATTER, not a string**, and both callers
   used it as the answer -- so the readout and the value-axis labels printed the
   function's own source.  It only showed where a host supplies `valueFmt` AND
   there are margins to label in, and the clip editor is the first view to do
   both.
 - **Points outside the loop window were drawn and grabbable.**  They are part
   of the curve and not part of what the clip plays, and at their own `t` they
   land inside the window's repetitions -- which reads as the shape wrapping
   round on itself.

The hover readout moved to the top left of the plot, under whatever gutter the
host left above it.  Bottom right is where the scrollbar and the axis labels
already are.


## 2026-09-20

 - **A repetition's points were drawn a fraction of the way along.**  `reps`
   hands back OFFSETS on the axis, and the painter multiplied them by a
   per-period pixel width -- right only while a period was 1 axis unit.  With a
   loop the period is the loop's WIDTH, so the paint and the hit test disagreed:
   the point you could grab was not the point you could see.  The dashed
   boundaries had the same error, drawn from the offset alone rather than from
   the loop's own start.
 - **The wheel zooms ONE axis**: Ctrl takes time, Ctrl-Shift the value.  Both at
   once meant zooming in on a moment of the shape squashed the shape.
 - **Doubling is `curveEdit.doublePoints`**, shared by the clip editor and the
   spline view -- so a Curve component has it too.  What it is for is anything
   that reads a shape's length from OUTSIDE it: double the shape and double the
   length and what plays is unchanged, with the period twice as long.


## The editor's chrome (2026-09-20)

 - **The wheel IS the zoom** in a view that owns one: plain takes time, Shift
   the value, and Ctrl does the same so the app-wide pair still works.  A bare
   wheel used to scroll a zoom window that usually does not exist yet, which is
   to say it did nothing.  Panning is the scrollbars and the middle drag.
 - **The scrollbars' room is reserved whenever they CAN appear**, not only while
   they are there.  Taken as they appeared, the plot shrank and everything in it
   jumped up -- the axis labels landing under the bar that had just displaced
   them.  The time labels are drawn below that reserved room.
 - **Resize replaces Scale**: a length in bars and a tick.  Scaled, the shape
   stretches to fit; unscaled it stays where it is in TIME, so room added at the
   end is silent and room taken away is chopped.  `curveEdit.resizeCurve`, and
   the tick is `PromptDialog`'s new optional checkbox.

The Y labels reading the same and running off the edge was the `valueText` bug
from the day before -- every one of them was printing the function's own source,
which is identical and long.  The left margin is wider now for labels in real
units.


## Build order

 1. **Data, engine, upgrade, tests.  DONE 2026-09-19.**  `engine/clips.js`,
    `audio/Automation.js`, `engine/upgrade.js`, `engine/strips.js`, the deletion
    in `engine/transport.js`, `test/automation.js`.  The editor works on
    converted data as a single clip per lane, which is all a converted project
    can hold: nothing in the UI can make a second one yet.

    Two things had to give that the plan did not foresee.  A clip is addressed
    as `{data: ['clips', lane], index: clip}`, which `uiElement.elPath` already
    resolves -- and `faces.stripEl` resolves a function for ANY key, so the face
    element reaches it with `data: i => ['clips', i]`.  That is what lets every
    reader and writer of an element's bag go on working unchanged, the face
    element and `mediaHolder` included.  The one seam that had to be cut is
    `mediaHolder.mediaAt()`: a multi-item load fills forward from the element's
    own index, and an Automation's is now the clip rather than the lane.
    *(2026-09-29: the fill-forward is gone, and `mediaAt`/`elAt` with it.  Their
    override on the Lanes editor wrote every load into clip 0, so "Open into
    clip" on a lane's second clip previewed that clip and committed the first.)*
 2. **Display.  DONE 2026-09-19.**  A LaneView entry gained `row` and `span`,
    `Lane` gained `repeat`, and the painter gained `paintClip` and `paintGaps`.
    Clips are visible with their names, frames, repeat dashes and held gaps, and
    their points edit as they always did; no clip gestures yet.

    Three things worth knowing, none of them in the plan:

     - An entry's `span` is in WINDOW units and the view clamps it to the plot,
       narrowing its `axis` by whatever it cut off.  It has to happen there:
       the host works in window units and does not know where the plot is, and
       an unclamped rect is sampled per pixel across its whole width -- a long
       clip zoomed in is a buffer nobody can allocate.
     - The row layer -- background, grid, loop, gaps -- is painted ONCE per row
       and the entries after it.  Per entry, the second clip in a row cleared
       the first one off it.
     - The curve repeats per PIXEL inside `Lane.samples`, so it needs nothing;
       points and handles are drawn at their own `t` and so land in the first
       repetition only.  They are re-drawn per repetition through a translate,
       the axis being affine in exactly that coordinate (`Lane.reps`).
 3. **Clip gestures.  DONE 2026-09-19**, less rename and a multi-clip band.
    Select, move, cross-lane drag, trim either edge, double-click to make one,
    Delete to remove one, snapped throughout, overwriting on every commit.

    The preview lives INSIDE the view, in `drag.span`/`drag.axis`, not in the
    `lanes` prop: that prop is watched deeply, so rebuilding it per pointer move
    would redraw the whole canvas for a gesture that moves one clip.  What the
    view previews is cosmetic and what the host commits through `place` is
    authoritative -- the two do the same arithmetic in different units, the view
    in window units and the host in bars.

    Snapping is the HOST's (`clipSnap`), since only it knows the grid and where
    every other clip's edges are; Alt is the view's and never calls it.  A
    press on the name strip moves, within `EDGE` px of either vertical edge
    trims, and the body still edits points.
 4. **Clipboard and context menu.  DONE 2026-09-19.**  `engine/Clipboard.js`
    gained a second payload -- `skwerl-clips`, clips relative to the earliest
    start and the topmost lane -- which neither reader can mistake for the
    other's.  The editor listens for the clipboard's own events and answers only
    while the keyboard is inside it, so the grid's copy and this one cannot both
    fire.  The right button opens the clip menu everywhere a point is not under
    it, and rename lives there rather than as an overlay on a strip a dozen
    pixels tall.

    One clip at a time: a band that takes CLIPS rather than points is what would
    make it several, and that is still not built.
 5. **Media and the face.  DONE 2026-09-19.**  Open and Save act on the
    selected clip, a load into an existing one replaces its CURVE and leaves its
    placement alone, and a loaded file names the CLIP rather than the lane --
    a lane's label is its own and is not the file's to say.

    The face draws the whole lane: every clip where it sits on the song, the
    held value between them, and a tick at every clip edge.  It is a hand-rolled
    canvas rather than a LaneView, so it reads the lane through
    `clips.valueAt` -- the same arithmetic the panel and the worker use, which
    is what stops three pictures of one lane from disagreeing.

    Still outstanding: a band select over CLIPS.  Copy, cut and delete act on
    the selected clip alone until there is one.
