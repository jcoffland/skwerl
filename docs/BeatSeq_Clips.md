# Beat Seq as one lane

A Beat Seq is one step sequence, and a seq clip on a Lanes lane is the same
thing: one lane of steps.  The Beat Seq drops everything a Lanes already does
-- lanes, labels, strips -- and becomes a plain component like the Piano Roll
or the Sampler, sharing its editor with the seq clip.

THE PLAN, agreed with Joseph 2026-09-26, and built the same day -- see the
Log at the end.


## Why

- The Beat Seq is a strip component of up to 128 lanes with labels, banks of
  whole lane stacks, and lane add/delete.  Lanes does all of that already, and
  better.
- The step editor carries the Beat Seq's lane controls into a seq clip, where
  they make no sense.  Its Add Lane adds a lane to the Lanes component itself,
  outside any undo scope.
- A seq clip borrows the note and sample clips' play region (start and end
  markers).  A sequence has no need of one: its step size and step count ARE
  its loop, and the clip repeats it.
- Seq clips are read-only on their lane; curves are edited in place.
- Auditioning a lane that has no data yet throws in the worker: the audition
  writes into a lane that does not exist.  One lane, always there, is what
  makes that impossible -- a Beat Seq always holds a pattern and a seq clip is
  made with its sequence.


## What a sequence is

One shape, a Beat Seq's pattern and a seq clip's content alike:

```
{steps: 16, div: '1/16', vels: [], lens: []}
```

- `steps` and `div` (the step size, one of the Beat Seq's divisions) are the
  loop: `steps × div` beats, repeating.  `div` moves from the component into
  the sequence.
- `vels` 0-1, 0 a rest; `lens` 0-1 of a step, default 1 -- as now.  Values past
  `steps` are kept, as now.


## The Beat Seq component

- **Data**: `{patterns: [seq…], pattern: 0}` -- banks kept, named as the Piano
  Roll's are.  No `lanes`, `labels`, `div` or `banks`.
- **Ports**: inputs `phase`, `gate`, `play` as now; ONE output, `note`.
- **Not a strip component**: no `grow`, `stripLists`, `LANE_UI`, per-lane
  outputs or state.  All strip code for it goes.
- **Face**: the step view, the port dots, and the `play` select -- on the face,
  where the Piano Roll has its own.
- **Playback**: one PlayHead over the pattern on show, stepping at its `div`.
- **Media**: a `.skwerl-seq` file's sequences load as its banks, and Save writes
  its banks.  Dropping one on the grid builds a Beat Seq with those banks.


## The seq clip

- **Content**: `clip.seq` is a sequence, `div` included.
- **Its size is its loop**: the clip's `len` on the lane is how long it plays,
  and its steps repeat through it every `steps × div`.  No play region: `off`
  and `span` go for seq clips, and the editor's loop fields with them.
- **Inline editing on the lane**, as a curve is: click and drag step values
  on the clip, right-drag to erase.  WHAT is edited is the clip's own: an icon
  on its header cycles through the modes -- Velocity, Length.  The same icon
  can later give a note clip its velocity, pressure and the rest.  Double
  clicking the header opens the full editor, as a curve's does.


## The editor (BeatSeqEditor)

One lane, whichever it edits -- a Beat Seq's pattern, or a clip's `seq`:

- **Kept**: open/save, undo/redo, step size, mode (Velocity/Length), steps and
  ×2, clear, random, sweep, zoom, the selection and copy/paste within the lane.
- **Banks**: only for a Beat Seq (a clip is one sequence).
- **Gone**: every lane feature -- lane rows, labels, add/delete lane, lane
  height, the lane stack's ruler -- the loop fields, and the `play` select
  (on the face now).
- Auditions write into the sequence it edits, which always exists (see Why).


## Upgrading what exists

A Beat Seq saved with **one lane** stays a Beat Seq, in the new shape: its
banks' first sequences become its patterns, the component's `div` goes into
each, the bank on show is the pattern on show, and its `note0` wires move to
`note`.  Its label is dropped (a one-lane Beat Seq has no lane to name).

A Beat Seq saved with **more than one lane** becomes a **Lanes** component, in
place (same id and position; the Lanes class decides its size):

- Each of its lanes becomes a lane of the Lanes, named by its label, holding
  ONE seq clip that spans the song and repeats the lane's steps -- which is
  how it played (it looped forever).  `div` goes into each sequence.
- The bank on show is what is converted; other banks are dropped.
- Its `note#` wires move to the Lanes lane's `note#`.  Wires into `gate`,
  `phase` and `play` are dropped: Lanes has no such inputs yet.
- Inside compounds too.  (A compound face element showing a Beat Seq lane --
  none are known -- is left for the upgrade to report.)

Seq clips saved before `div` existed get the division nearest their old step
length (`bars × barBeats / steps`), and lose `off`/`span`.


## Order

1. The sequence shape and the seq clip (content, loop = steps × div, no play
   region, DSP), with the upgrade of existing seq clips.
2. The Beat Seq component, one lane, banks, play on the face, not a strip;
   media load/save/drop.
3. The editor, one lane.
4. Upgrading saved Beat Seqs: one lane to the new Beat Seq, more to Lanes.
5. Inline editing of seq clips on the lane, with the mode icon on the clip
   header.
6. Help, tests, and the old tests of the lane stack (test/seq.js) rewritten.


## Log

**2026-09-26 -- built, all six steps.**  The sequence shape and its helpers are
`engine/seqData.js` (`BLANK_SEQ`, `stepBeats`, `loopBeats`, `nearestDiv`,
`seqsOf`).  The Beat Seq is one lane: `{patterns, pattern}`, one `note` output,
the `play` select on its face, no strip code.  A seq clip is `{kind: 'seq', at,
len, seq}`, repeating `steps × div` through `len` from its start, and is edited
on the lane with a mode badge on its header.  `upgrade.js` brings seq clips a
`div`, a one-lane Beat Seq the new shape, and a multi-lane one a Lanes.

Tests: `test/seq.js` rewritten for the one lane (clock, step size, play modes,
gate and phase, patterns, face, files, the clip's loop, a running graph);
`test/upgrade.js` has the three upgrades; `test/lanescomp.js` has the seq
region and chop under the new loop; `test/faces.js`, `help.js`, `dests.js` and
`grow.js` use Lanes where they used the Beat Seq as a strip component.

Checked in a headless browser the same day: the Beat Seq's editor and banks,
a seq clip edited on the lane and in the editor, playback with no worklet
errors (the "Cannot set properties of undefined (setting 'vels')" Joseph hit
editing a seq clip's velocity is gone), drum-demo upgraded to a 12-lane Lanes
firing the same onsets, obsidian-3's eight one-lane Beat Seqs kept, and
`.skwerl-seq` save/open/drop.  Fixed after the checks: a seq clip saved empty
(`SeqPaint.saveData` wrapped twice), converted lanes stopping at bar 32 in a
song with no end (`upgrade.js` `OPEN_BARS`, passed `song.open`), the Curve
panel showing seq clips as editable with nothing to write them (`LaneView`
`editSteps`, on only in the Lanes editor), undo leaving filled arrays where
there had been none (`BeatSeqEditor.startOps`), a right-click on an empty
lane's body opening nothing, and a load step named "load curve" whatever was
opened (`mediaHolder`, now the item's kind).  `seqPick.js` is deleted.

Decisions the agents took, for Joseph to overrule: each converted lane holds
one voice (`voices: 1`, as the Beat Seq was voiceless); a left trim restarts
the steps (a sequence has no phase to slide, so the Time tool does nothing on
it); `clip.mode` (the badge) is stored on the clip, not undoable.


### Open, as of 2026-09-26

- Cutting or splitting a seq clip restarts the right-hand piece at step 0
  unless the cut falls on a loop boundary -- asked, not answered.
- A horizontal step zoom in the editor: the old zoom only set lane height and
  went with the lanes -- asked, not answered.
- Dropping a `.skwerl-seq` onto a Lanes lane on the FACE does nothing
  (`Curve.vue` `mediaData` reads only curves).  The panel takes it, and every
  other clip kind, since 2026-09-27 (see docs/Lanes.md).
- Double-clicking a step on the lane records two steps: the first press's
  write, then the reset.
- `BeatSeqEditor` builds a commit from what is committed, so a second commit
  sent before the first one's echo (two quick pastes) is built on stale state.
- Lanes has no `gate`/`phase`/`play` inputs yet, so a converted Beat Seq's
  wires into them are dropped; it also ignores the groove a Beat Seq followed.


## 2026-10-06 -- the sequence editor's modes, and a readout

Joseph: a drag set velocity AND moved the event, so an off-grid one could not
be given a velocity without snapping it; pressure, chance and range were a
second row of bars under the first; and no readout of where the pointer is.
His picks: one mode menu with Move; keep Range; the readout in both editors.

- SeqEditor's mode menu (on the toolbar, `pr-mode`): **Move**, **Vel**,
  **Press**, **Chance**, **Range**.  Not a pref -- every open is Move (local
  `valueMode`, which is the editor's `expr`).  Move: a drag moves events in
  time alone (`SeqEdit.moved` takes no value from the vertical).  The others:
  the bars ARE that value, each in its own hue (cyan, green, gold, 300), and a
  press on an event sets it and moves nothing -- the selection where the press
  is in it, else a SWEEP: every event the pointer crosses, each at the value
  where it crossed, interpolated between moves so a quick stroke misses none.
  Arrows up/down step the mode's value; Draw writes velocity from the click
  height only in Vel.  The roll's strip is gone from it (`exprOn` false).
- NoteEditor grew the hooks: `inExpr(x, y)` (the roll: its expression row;
  a sequence: an event, in a value mode), `setExpr`, `readoutValue`.
  `noteDraw.drawEvent` takes a `level` and `hue` where the editor gives them;
  the face is unchanged (velocity, cyan).
- Readout, top right of both editors' first bar: `bar:beat`, then the pitch of
  the row (roll) or the mode's value at the pointer (sequence).  Sized to its
  text: a reserved width overflowed the roll's bar at 940px.

Browser, real input on a seq clip with an event at 1.13: Vel set it to 0.90
and it stayed at 1.13; Move took it to 1.25 with its velocity untouched; a
Press stroke across four events set all four; the readout reads `1:2.09  press
0.60`.  The roll: its corner select and row as before, readout `1:2.10  D1`.


## 2026-10-06 -- Select, and the time actions on the bar

Joseph: the Time tool seemed only to draw a box -- its actions were a menu on
the right button inside the span, which nothing on screen said.  His picks:
call it Select with the I-beam; the actions on the toolbar; the selection
drives every tool; the same in the curve clip editor.

- `tools.toolModes`: the `time` mode (id kept, a stored tool) is **Select**,
  `fa-i-cursor`, the `text` cursor -- the roll, a sequence and CurveCanvas.
  The Lanes view's own Time tool (a clip's phase) is a different list and is
  unchanged.
- `TIME_MENU` is `TIME_TOOLS`: Set loop, Delete time, Insert time, Duplicate
  time as lucide buttons (Repeat, FoldHorizontal, UnfoldHorizontal, CopyPlus)
  after x2, disabled with nothing to act on.  They act on the Select span,
  else on the time the selection covers (`NoteEditor.timeSpan`,
  `CurveCanvas.timeSpan`, which the canvas reports with a `span` event from
  `redraw`).  The menu, `ItemEdit.inTimeSel`, CurveCanvas `timeOps`/`time` are
  gone; the right button inside a span deletes what is under it, as anywhere.
- Clear deletes the selection where there is one; x2 is Duplicate time over
  the selected time where there is some -- in the roll, the sequence and the
  curve editor.  (The roll's Duplicate time lands over what is there, as it
  always did; the curve's pushes what follows along.)
- docs/Mouse_Input.md and the help say so.

Browser: a sequence of eight events -- the buttons off, a Select drag over
beats 2-4 turns them on, Delete time takes 2 and 3 out and the loop to 6;
two picked events make the span 0..1.5, Clear deletes just them, x2
duplicates their time.  The curve editor: two picked points enable the
buttons, Delete time takes 13.75 bars out of a 90-bar curve.

Open: the help test fails on `part.gestures` -- the roll's gestures hint was
removed from the template (not in this change); its help sections remain.
(2026-10-08: the two sections removed, the suite green.)


## 2026-10-06 -- one Duplicate, Ctrl-G, the mode menu back in its corner

- Deleting a selection (Delete, Ctrl-X, Clear) clears the Select span with
  it: `ItemEdit.deleteSelected` drops `sel`, in every editor on it.
- Legato is Ctrl-G: Chrome keeps Ctrl-T (and N, W, Tab) and never hands it
  to the page.
- One Duplicate: x2 is the command on Ctrl-D among the others, the selected
  time again after itself (over what is there in the roll), else the pattern
  and its loop doubled.  The old Duplicate (selected notes after themselves)
  and the Duplicate time button are gone.  The time a selection of notes
  covers rounds up to the grid, as the old Duplicate's step did, so a bar of
  short 1/16s copies into the next bar.  The curve editor's 2x is its one
  doubler likewise.
- The sequence's mode menu is back in the bottom left corner, the roll's
  expression select (icon only until opened); Move wears `fa-arrows`; Range
  is "Velocity Range".

Browser: the corner menu with the move icon, no menu on the bar; Ctrl-G
legatos the two picked events; Ctrl-D over them duplicates their time
(0..1.25 at a 1/16 snap); a Select span over beats 4-6 and Delete removes the
two events and the span.


## 2026-10-06 -- a resize stops a grid step short

An end dragged onto the other snapped to it and left the note MINDUR (a 64th)
long.  With a grid, `NoteEdit.resized` now holds each end to the grid line
nearest the other one (`snap(.., Math.ceil)` from the start, `Math.floor`
from the end); MINDUR without one, and a note already inside one cell is not
stretched by the rule.  Notes, sequence events, and both on a lane.
itemedit.js: pulled onto the other end, from either side, it stops a step
(0.25) short -- a 64th on the old code.


## 2026-10-06 -- Delete time keeps what runs past the range

A range over the front of an event deleted the whole event, the loop still
shrinking by the range: `timeRange.deleteTime` dropped every note that BEGAN
inside, by design until now (test/timerange.js asserted it).  Now one that
runs past the range's end keeps that part, moved to where the range began;
a remnant under MINDUR goes.  Roll and sequence alike.  Browser: a span
1.75-2.25 over an event 2-2.5 leaves it at 1.75 for 0.25, the next one back
from 3 to 2.5, the loop 4 -> 3.5.


## 2026-10-06 -- Join walked the list as stored

Join sometimes joined neighbours and sometimes deleted them: it walked the
notes in STORED order, which a move or a copy leaves out of time order, so an
earlier event met after a later one read as overlapping it, merged into
nothing and was dropped.  Now in time order (`targets()`), only the notes it
actually joins removed.  A sequence's tooltip says "events that touch or
overlap into one" rather than notes of one pitch.  Browser: an out-of-order
list [2, 0-1, 1-1.5, 3] joins to 0-1.5, 2, 3 with Ctrl-J.


## 2026-10-07 -- the shared tools in words for both, and two icons

The roll's tools and commands are the sequence's too, and their tooltips said
"note".  Now: Quantize "starts onto the snap grid", Legato "each runs to the
next", Join "events that touch or overlap into one", Pointer/Draw "writes an
event", the scope "N selected", Fit "to the events and the loop".  The
pitch-only ones (step, scale lock, fold, invert) are the roll's alone and
keep theirs.  A command may name a lucide `icon`, drawn in place of its
glyph: Join is Merge, Humanize PersonStanding.
