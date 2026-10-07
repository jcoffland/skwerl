# Lanes

**P1 and P2 are built.**  The log is at the end, newest last, in the shape
`Automation_Clips.md` uses; **Build order** says what each phase covers.

Where it stands:

 - `Lanes` exists, replaces `Automation`, and does everything it did for curves:
   two lanes to start, three ports a lane, the `+`, the reorder grips, the
   resize-grip rule, and the upgrade.  100 suites pass and the A/B suite is
   flat.
 - **Not verified in a browser.**  Every claim below is from the Node suites;
   the editor has not been opened.
 - **One loose end:** `src/audio/Automation.js` is still in the tree, marked
   `retired` so it is out of the palette and no project can hold one.  It is
   kept because `test/grow.js` is written against it -- it was the only
   component that grew IMPLICITLY on a wired output, and that suite reads the
   strip machinery through its geometry.  Re-pointing those tests at
   `OutputSelect` is what lets the file go.
 - The view and the panel no longer assume a curve: a clip's body, its
   grabbable overlay and the editor it opens all come from `ui/clipPaint.js`,
   keyed by the same name `engine/clipKinds.js` uses.
 - **P3's engine work is done.**  A voice domain is rooted by an OUTPUT now, not
   by a component, and a Lanes lane with note clips on it is one.  Two lanes at
   3 and 5 voices feed consumers 6 and 10 slots wide and share nothing; a lane
   with no note clips roots no pool at all.  The A/B suite is flat across every
   step of it.
 - **P3's DSP is done.**  A lane plays note clips and step clips onto its own
   voices, through the same scheduler a Piano Roll uses -- extracted, not
   copied.  Two lanes sound their own pitches and neither reaches the other.
 - **P3 is complete.**  Every kind opens its own editor on its own payload:
   `BeatSeqEditor` and `PianoRollEditor` take the bag from a host now, the way
   `ClipEditor` already did.
 - **All five phases are built.**  A lane is a track: four kinds of clip on one
   row, three ports, a voice domain of its own, and each kind drawn, played and
   edited by its own entry in two registries.
 - **The browser pass is well along and NOT finished.**  Twenty-odd rounds of
   it are logged at the end, one numbered entry each; what is still open is
   section 4, and it is short.  Everything not in that log is from the Node
   suites and the A/B runner, which say the arithmetic and the wiring are right
   and nothing about whether a pixel renders.

`Lanes` replaces `Automation`.  It is the same component -- a stretch of the
arrangement with clips on it -- except that a lane holds **any** kind of clip,
and may hold more than one kind at once: a curve, a beat sequence, a note
pattern or a sample, side by side on the same row.

Every decision below that had two defensible answers was put to Joseph
(2026-09-20); what he picked is marked **DECIDED** and the alternative is kept,
because a plan that does not say what it rejected reads later as a plan that
never considered it.


## What a lane becomes

An Automation lane is a curve source with one output.  A Lanes lane is a
**track**: it carries whatever is on it and publishes three ports.

    audio<id>   what the sample clips on this lane play
    note<id>    what the beat-seq and note clips on it play
    auto<id>    what the curve clips on it put out

A lane with no sample clips on it has a silent `audio` port; one with no curves
puts its `auto` port at the rest value.  Nothing about a lane says which kinds
it is "for" -- the clips decide, and a port that has nothing to say is quiet
rather than absent.  That is what lets a lane change job without being rebuilt.

**DECIDED: three ports always, not ports that appear per kind.**  Ports that
came and went as clips were added would make a wire's survival depend on what
was on the lane at the time, which is the one thing a patch cannot tolerate.
The cost is two usually-idle ports per lane; the worker skips a port with no
clips feeding it, so idle is cheap.


## Slots, and why the row is not one

A lane has two numbers and they must not be confused:

    slot   its identity.  Its ports are named from it and keep those names for
           life.  Storage is by slot.  The worker knows only this.
    row    where it is drawn.  A reorder changes this and NOTHING else.

**DECIDED: ports are named from the slot.**  The alternative -- positional
names with the connections rewired on every reorder -- was rejected: a compound
face naming `audio2` would silently come to mean a different lane after a
reorder, and a project saved either side of one would not describe the same
patch.

**A reorder is a UI fact.**  It permutes one array and touches nothing else: no
port is renamed, no connection is moved, no buffer is rebuilt, and the worker is
not told.  That is the whole reason the slot exists, and it is what keeps the
reorder out of the rest of the code.

A DELETE is the operation that really changes things, and it is the only one.

### The free list is derived, not kept

A delete leaves a hole.  Holes must cost nothing -- no port, no buffer, no
entry in a saved file -- and they must be filled again before the slot numbers
run away from the lane count.

**A new lane takes the lowest slot not in use.**  That is the free list, and
writing it down would be a second copy of something already knowable from the
first: a stored `free` array and a stored `next` can disagree with the lanes
themselves after an undo, and then the component allocates a slot that is
already wired.  Derived, they cannot.

    config.data = {
      // BY SLOT, with holes.  A hole is `null` -- it round-trips through JSON,
      // it indexes directly, and it builds no port and no buffer.
      lanes: [{name, voices, clips}, null, {name, voices, clips}],

      // row -> slot.  The only place the drawn order lives, and the only thing
      // a reorder writes.
      order: [0, 2],

      snap: true, laneH: 60, ...       // editor prefs, as Automation keeps them
    }

`lanes.length` is a high-water mark, not a count; the count is how many are not
null.  Trailing nulls are trimmed on write so a project that has been edited for
an hour does not carry a tail of them.

Reusing a slot is safe because a delete takes that lane's wires with it -- there
is nothing left pointing at the name by the time it is handed out again.  An
undo restores `lanes` and `order` together, as one value, exactly as
`stripLists` already restores a whole array rather than splicing one.


### What this costs in `strips.js`

`strips.js` is built on one sentence: *a strip is named by its position*.
`applyStrips` expands `'out#'` by index and `stripWire` renames ports on a
splice so the wires follow.  Lanes needs the suffix to be a **slot** while the
position stays the row.

One seam does it.  A class may declare how its strip keys are derived:

    static stripKeys(config) { return liveSlots(config.data) }

Absent, it is `[0, 1, ... count-1]`, which is what every existing component
means today and what every one of them keeps meaning.  `applyStrips` then takes
a LIST of keys rather than a count, and everywhere `strips.js` uses `i` for both
"which row" and "what to call it" the two are split into `row` and `key`.

`stripWire` is where the two schemes really part.  A positional component shifts
every name above a delete down by one; Lanes shifts nothing -- the deleted
slot's ports go and no other port changes at all.  Which is the same statement
as before: a slot is an identity, so deleting one cannot rename another.

`test/strips.js` passing untouched is the check that this is a generalization
and not a change.


## What a clip becomes

The lane bag itself is above, under **Slots**; this is what goes on one.

A lane's clips are sorted and non-overlapping exactly as they are today, and
`engine/clips.js` stays the shared spine for all of them -- `valueAt`,
`phaseOf`, `place`, `clampClip` and the rest care about `at`/`len`/`off`/`span`
and nothing else.  A clip gains one field:

    {kind, at, len, off, span, bars, name, ...payload}

    kind: 'curve'   points: [...]              as today
          'seq'     seq: {steps, div, ...}     a Beat Seq pattern, its own loop
          'note'    notes: [...], len in beats a roll pattern
          'sample'  src, rate, gain, loop      a sample reference

`kind` is absent on a curve clip, so an Automation converted to a Lanes does not
have to rewrite its clips -- they are already valid Lanes clips.  Everything
that reads a clip without caring what is in it goes on working.

The sample payload holds a **reference**, not audio.  A `.skwerl` is a document,
and inlining takes is what `Long_Clips.md` already refused to do.


## One clip mechanism, not four

**There is no per-kind clip logic.**  A kind says what it HOLDS and what it
SOUNDS like; it says nothing about what a clip IS, where it sits, how it is
placed, trimmed, moved, split, snapped, drawn as a block, selected, copied or
undone.  Four copies of that would be four places for the wrap rules in
`clampClip` and `fold` to drift apart, and those two took most of a week to get
right for ONE kind.

Most of `engine/clips.js` is already kind-agnostic and stays exactly as it is:

    clipEnd sortClips spanOf offOf clampClip phaseOf clipAt
    spanTo moveTo edgeTo trimTo place roomAt

Three of its exports are not, and are the whole of the refactor:

    valueAt endValues   sample a CURVE at a phase
    chopTo              bakes the region and its repeats into POINTS

Those move behind a registry, `engine/clipKinds.js`, one entry per kind:

    {key, out, blank, valueAt, chop, media}

    key        where the payload lives -- 'points', 'seq', 'notes', 'src'
    out        which of the lane's three ports it feeds, or null
    blank      a new empty clip of this kind, for Draw and for the + button
    valueAt    what it is worth at a phase
    chop       bake the play region in, where the kind can (a curve can; a
               sample reference cannot, and says so)
    media      the media kind it loads, saves and PREVIEWS as, for the gallery

TWO registries, not one, and the kind's NAME is the join.  The plan had a single
table with `paint` and `editor` on it, which is the wrong layer: `clipKinds.js`
is imported by the worker to play a lane, and a canvas painter has no business
in that bundle.  So how a kind is DRAWN lives in `ui/clipPaint.js`:

    {body, overlay, editor}

    body       one pass of the clip's content into its rect
    overlay    ...and whatever of it can be grabbed, drawn once per REPETITION
    editor     the panel component that opens when the block is opened

The split between the two is the repetition, and it is the kind that knows
which side it falls on: a curve's body repeats per PIXEL inside `samples`, so it
is drawn once for the whole rect, while a point is drawn at its own t and has to
be laid down again in every copy.  Walking the repetitions stays the view's.


### A preview and an editor per kind

Every kind gets both, exactly as a curve has both today -- a block drawn in the
lane that shows what is actually on it, and a full editor that opens from it.
Neither is written from nothing: each kind already has an editor in the app, and
the registry is what names it.

    kind     block preview              editor            media preview
    curve    the shape                  ClipEditor        drawCurve
    seq      the step grid              BeatSeqEditor     drawSeq
    note     pitches over time          PianoRollEditor   drawNotes
    sample   the waveform / peaks       SampleClipEditor  drawWave

All four editors live in `components/`, and three of them exist.  None is a
panel: `ui/panels/Automation.vue` is the panel, and it SWAPS `AutomationEditor`
for `ClipEditor`; a Beat Seq's editor is mounted by its own view when it is
roomy (`ui/BeatSeq.vue`).  So the work in P2 is to give `BeatSeqEditor` and
`PianoRollEditor` the same shape `ClipEditor` already has -- a host that hands
over the bag to edit and the undo scope to edit it in -- rather than a hard path
into their own component's `config.data`.

That is the one piece of real refactoring the editors need, and it is worth
doing for its own sake: it is what lets the same component edit a Beat Seq's own
pattern and a seq CLIP on a lane without knowing the difference.  `ClipEditor`
is the worked example of it (`docBag`, `docStamp`, `path()`, `hostEdit`).

Only the sample editor is new, and it is the smallest of the four: a waveform,
the play-region markers the curve editor already has, and a gain.

The media gallery previews follow the same table: a clip saved out of a lane is
an ordinary library file of its kind, so the gallery draws it with the preview
that kind already has (see `engine/mediaPreview.js`).

The spine never switches on `kind`.  It asks the registry, or it does not care.
`LaneView` keeps one hit test, one drag, one clipboard and one undo path, and
gains a paint dispatch and nothing else.

This is the first work in P1, before a single new kind exists: extract the
registry with `curve` as its only entry, and prove it by `test/automation.js`
passing untouched.  A registry with one kind in it that changes no behaviour is
a refactor that can be reviewed; a registry grown alongside three new kinds is a
rewrite that cannot.


## The parts, and what starts them

 - **Two lanes to begin with**, and lanes are added **two at a time**, so the
   count is always even and a row of the face always holds two.  This is the
   same geometry Automation draws (`LANE = 0.5` of a cell), where the odd lane
   out leaves half a row empty.
 - **The `+` button** in the panel adds a pair.  Automation grows by being
   wired -- the spare port is the reach for the next lane -- which cannot work
   here: three ports per lane means three spares, and "wire any one of them"
   is not a gesture anyone would find.  So Lanes is `explicit` (see
   `grow.js`), and the panel is where it grows.
 - **A grip per lane** reorders by dragging and deletes.  Reorder is a splice
   of `data.lanes`; delete takes the lane's ports with it, which is the one
   operation that *does* disturb connections.
 - **The face resize grip** adds lanes as it always has.  It may only REMOVE a
   lane when that lane is empty and unwired -- the same three-way hold
   `strips.js` already implements (a wire, a face reference, or data).  Dragging
   the grip up past a lane that fails the test stops there.


## Sample and note clips

**DECIDED: notes get the roll's whole expression set; samples get basic
playback.**

A note clip carries `{t, dur, note, vel, pres, glide, chance, range}` per note,
which is what `PianoRoll` already persists -- it is data and a scheduler, so
full parity is nearly free and a format that starts lossy can never be widened
without a conversion.

A sample clip plays at a rate with a gain and an optional loop.  It does **not**
get `SampleWindow`'s paged reads, the grain train, or `stretch`.  Those are the
expensive, risky parts of `Sampler`, and a lane that can play a drum loop in
time is worth having long before a lane that can granulate one.  `Sampler`
remains the component for that, and a sample clip that needs it is a Sampler
wired to a note lane.

## Voice domains: one per lane

**DECIDED: every lane roots its own voice domain.**  A lane with no note clips
is mono; one with note clips is as wide as its own `voices` setting, which
defaults to 8 as a Piano Roll's does (2026-10-08: it was the context's, and the
DSP read the mono pool's 1 instead -- see the log).

Which the engine cannot do today, and this is the one piece of real engine work
in the plan.  `VoiceDomains.analyze` reads

    const sources = [...components.values()].filter(c => c.config.polySource)
    for (const src of sources) pools.set(src.id, sourcePool(src, ctx, ...))

-- **one pool per component id**.  A component roots exactly one domain, and
`comp.pool` is a single field on it.

The elegant generalization is already latent in what a domain IS: a domain is
rooted by the thing that EMITS notes, and that is an output port, not a
component.  A component with one note output roots one domain, which is every
note source there is today and leaves `MIDIIn` and `PianoRoll` untouched.  A
component with N note outputs roots N.

So the pool key becomes `(component, port)` rather than `component`, and
`comp.pool` becomes a pool per note output for a source that has several.
Downstream assignment does not change at all: `adjacency` already tracks
upstream per INPUT PORT, so a wire out of `note2` already carries its own
identity through `assign` -- it has simply never had a different pool at the
other end of it before.

`sourcePool`'s width comes from the lane rather than the component:

    a lane with no note clips   roots no pool -- it is mono, and a mono note
                                port is what an empty lane should cost
    a lane with note clips      `lane.voices ?? 8`, its own setting
                                (Lanes.laneVoices; a lane of sequences is 1)

The "no clips, no pool" half is not a shortcut -- it is the same rule as the
rest of this document.  An empty lane allocates nothing: no pool, no voice
slots, no buffers.  The pool appears when the first note clip lands on the lane
and goes when the last one leaves, which is an ordinary `analyze` re-run, the
thing that already happens on every shape change.


## Replacing Automation

**DECIDED: retire it and convert automatically.**  `upgrade.js` already has the
`RETIRED` mechanism for exactly this.  Every `Automation` in a loaded project --
and in the undo stacks it carries, which `upgradeHistory` walks -- becomes a
`Lanes` with one lane per Automation lane, its clips moved across unchanged, and
`out<i>` rewired to `auto<id>`.

The conversion has to be right the first time, because it runs on every existing
project the moment this ships.  It is therefore the thing `test/lanes-upgrade.js`
covers before anything else is written: a fixture project per shape (empty lane,
several clips, a compound holding one, a wired one, one in an undo stack).


## Build order

**P1 -- curve parity.**  `Lanes` with curve clips only: the slot-keyed ports, two
lanes to start, the `+` button, the reorder grips, the resize-grip rules, three
ports per lane with `note` and `audio` silent, and the upgrade from Automation.
At the end of P1 a Lanes does everything an Automation did and nothing more --
which is what makes the port and reorder machinery reviewable against a clip
kind that already works.

**P2 -- the editor.**  `LanesEditor` from `AutomationEditor`: the `+` button,
the reorder grips, and the block preview and editor both taken from the registry
rather than assumed.  `ClipEditor` becomes the `curve` row of that table, and
opening a block opens whatever its kind names.  Nothing new is drawn or edited
in P2 -- it is the dispatch, proved with one kind in the table, exactly as P1
proves the spine.

**P3 -- note and seq clips.**  The engine work first -- a pool per note OUTPUT
rather than per component -- with `MIDIIn` and `PianoRoll` unchanged and the A/B
suite flat, THEN the two kinds that feed it and the per-lane `voices` setting.
Splitting those two is what keeps a voice regression attributable: if the A/B
suite moves, it moved on the engine change, before a single note clip existed.

**P4 -- sample clips.**  The audio port and basic playback.

**P5 -- the mixed lane.**  What it means to have all three ports live at once:
the face, the meters, and whatever the browser says is wrong by then.


## 2026-09-20 -- the kind registry

The first piece of P1, and deliberately the one that changes nothing.

`engine/clips.js` had three exports that knew what was inside a clip --
`valueAt` and `endValues` sampled a curve, and `chopTo` rewrote points.  The
other fifteen did not, and never should.  So:

 - **`engine/clipKinds.js`** is new: one entry per kind, `curve` the only one.
   It holds `{kind, key, media, label, blank, valueAt, chop}` and imports
   nothing from `clips.js`.  The placement calls in; a kind never calls back
   out, which is what keeps the pair from becoming a cycle the moment a second
   kind wants a helper.
 - **`clips.stretches(clip)`** is new and is the half of `chopTo` that was
   never about curves: the walk over a clip's repetitions, handing back
   `{bars, off, end, list}` where each entry is one repetition's `phase`,
   `room` and the two ends of it in the clip's own 0..1.  Every kind that can
   bake its repeats in walks that same list.
 - `chopTo` is now four lines: walk, ask the kind, and where the kind hands
   back nothing -- a sample reference cannot be baked -- the clip stands.
 - `endValues` keeps the limit-from-inside rule (`phaseOf(...) || 1`), because
   that is a fact about a clip's END and not about a curve.  Only the sampling
   moved.

Two epsilons that had been sharing one name are now apart: `clips.EPS_T` is a
stretch of time too short to emit, `clipKinds.EPS_T` is two points too close
together to be two.  They are equal and they are not the same idea.

Checked by not moving: `test/automation.js` passes untouched, and the A/B suite
reports every graph unchanged.  Nine assertions were added for the seam itself
-- no kind is a curve, an unknown kind is a curve, the walk is the placement's,
and a chop with nothing to bake leaves the clip alone.


## 2026-09-20 -- P1

`Lanes` is in, `Automation` is out, and the curve half of a lane does what it
always did.

**The seams.**  Two, both of the same shape -- *a class may say otherwise* --
and neither changes a component that does not:

 - `strips.stripKeys(klass, config)` is what each strip is NAMED by, in row
   order.  The default is `[0..n-1]`, which is what every existing component
   means; `Lanes.stripKeys` hands back its slots.  `applyStrips` takes that list
   rather than a count, and `faces.stripEl` grew a fourth argument so a row and
   a key can differ.
 - `strips.stripData` delegates to `klass.stripData` where there is one.  The
   count field and the per-strip lists describe a component whose strips ARE
   their positions; a Lanes keeps its lanes by slot and its order in a list, so
   the splice it wants is a splice of neither.

`growCount` also takes the LENGTH of a list where the count field names one,
which is how `order` counts the rows without a second field saying how many
there are.

**The component.**  `data.lanes` is by slot and may hold `null`; `data.order` is
row -> slot and is the only thing a reorder writes.  A new lane takes the lowest
free slot, derived rather than stored.  Trailing holes are trimmed; a hole in
the middle is kept, because `lanes` is indexed by slot and closing it up would
move every lane above it.

`canShrink` is the resize grip's rule: it may always add, and may only take a
lane away when that lane is empty and nothing is wired to it.  Deleting one on
purpose goes through the editor's own grip, which does not ask.

**The upgrade.**  `RETIRED.Automation` converts on load: lane `i` becomes slot
`i`, so `out<i>` becomes `auto<i>` and every wire lands where it was.  The clips
come across untouched -- no `kind` means curve -- and the old keys go rather
than being merged over, which needed `spec.data` to state the whole bag instead
of a fragment to merge.  Ten assertions cover it, idempotence included.

**A kind that is not a kind.**  `kindOf` used to answer CURVE for anything it
did not recognize, which put a sample clip on the automation output the moment a
second kind was written down.  `UNKNOWN` is the answer now: it resolves, so the
clip still draws and can be moved and deleted, and it feeds no port.  Which port
a kind feeds is `out` on its registry entry, and that is what the DSP filters
on -- not the kind's name.

**`retired` is not `internal`.**  A class the engine makes for itself and a
class on its way out are two different claims, and `placeableTypes` keeps both
out of the palette.  Automation is the second.

**What is NOT done.**  The editor has not been opened in a browser.  The grips,
the `+`, the drop indicator and the lane-bag plumbing are all reasoned and
unit-tested, and the last dozen rounds of this project say that is not the same
thing.


## 2026-09-20 -- P2, the dispatch

Nothing new is drawn and nothing new is edited.  What changed is that the view
and the panel stopped ASSUMING a curve.

**`ui/clipPaint.js`** is new, with `curve` as its only entry, and it is a second
registry rather than more of the first.  The plan had one table carrying `paint`
and `editor` alongside `valueAt` and `chop`; that is the wrong layer.
`engine/clipKinds.js` is imported by the worker, and pulling `curvePaint` into
it would put a canvas in the audio bundle.  The kind's NAME joins them, which
`test/lanescomp.js` now checks from both ends: every engine kind has a painter,
answering to the same name and naming an editor.

**`LaneView` asks rather than knows.**  The entry's body and its grabbable
overlay both come from `paintOf(spec.kind)`, and the repetition walk, the
clipping, the frame, the header and the repeat boundaries stay where they were
-- those are placement, and placement never asked what was inside.  The ghost on
the pointer goes through the same table, because a preview of what will land has
to look like what will land.

`kind` is a new field on a lane entry, absent for a curve, so every host that
has no clips at all -- a Curve, a transfer curve, the clip editor itself --
names nothing and gets the curve painter, which is what it has always had.

**The panel opens what the kind names.**  `ui/panels/Lanes.vue` resolves the
open clip's editor through `paintOf`, so `ClipEditor` is the `curve` row of a
table and not the answer.  A kind with no editor opens nothing and the stack
stays up, which is what an unknown clip should do.

**`AutomationEditor` is `LanesEditor`**, file, component name and help area
together -- the class it edits has been called Lanes since P1.

Checked by not moving: 100 suites pass, the A/B suite reports every graph
unchanged, and `help ok` after the area rename.  Browser: still not opened.


## 2026-09-20 -- P3, slice one: the wire knows which port it left by

The engine work before any note clip, as the build order says -- and it splits
into slices, of which this is the first and the only inert one.

`VoiceDomains.adjacency` resolved the source endpoint and then threw the PORT
away: upstream was `dstPort -> [srcId]`.  Every set was looked up by component,
which is exactly right while a component publishes one set for all its outputs,
and is the thing that cannot express a domain per output.

Now it is `dstPort -> [{id, port}]`, and `setOf(after, src, ctx)` prefers
`after.get('id:port')` before falling back to `after.get(id)`.  Nothing writes
the per-port key yet, so every lookup takes the fallback and the answer is the
one it always was.

Checked by not moving: `voices`, `unison`, `wsunison` and the other voice suites
pass, 100 suites pass, and the A/B suite reports every graph unchanged.

### What is left in P3

 - **A pool per output.**  A class says which of its outputs root a domain and
   how wide -- `static polyPorts(config)` beside `polySource` -- and `analyze`
   builds one pool per named port, keyed `id:port`, publishing each into `after`
   under that key.  `comp.pools` carries them for the rest of the engine.
 - **BufferEngine.**  `srcComp.pool` becomes the pool of the port the wire left
   by, at the connection sites (`voiceMap`, `srcVoices`) and in output
   allocation.  This is the risky half: a wrong voice map puts notes on the
   wrong voices and does it quietly.
 - **Then the kinds.**  `seq` and `note` entries in both registries, the
   per-lane `voices` setting, and the editors reworked to take their bag from a
   host the way `ClipEditor` already does.

Slicing it this way is deliberate: if the A/B suite moves, it moved on the
allocation change, with the plumbing already proved inert underneath it.


## 2026-09-20 -- P3, the engine: a domain per output

**A voice domain is rooted by the thing that EMITS notes, and that is an output
port, not a component.**  One note output roots one domain, which is every
source that existed before this -- `MIDIIn` and `PianoRoll` are untouched.  N
note outputs root N.

Four changes, each verified before the next:

 1. **The wire knows which port it left by.**  `adjacency` was `dstPort ->
    [srcId]` and is now `dstPort -> [{id, port}]`; `setOf` prefers
    `after.get('id:port')` and falls back to the component.  Inert on its own.
 2. **A pool per declared output.**  `static polyPorts(config)` on the CLASS --
    not the config, which crosses to the worker as data and cannot hold a
    function -- names the outputs that root a domain and how wide each is.
    `analyze` builds one pool per named port, keyed `id:port`, publishes it
    under that key, and hangs the set on `comp.pools`.
 3. **A port's width is the port's.**  `AudioComponent.poolFor(port)` is the one
    statement of it: output buffers are allocated at their own pool's width, and
    `ctx.pools` carries the pools to the DSP so a note can be allocated a voice
    on the lane it belongs to.
 4. **BufferEngine reads the source PORT.**  Every place that read
    `srcComp.pool` -- the voice map, `srcVoices`, the fold, the measure edges --
    now reads `srcComp.poolFor(con.srcPort)`.  This is the half that fails
    quietly: reading the component's would give two lanes the same width and put
    a note on the wrong voice.

**The trap that nearly got through.**  `resize` rebuilt a component only when
its OWN width moved.  A Lanes is mono -- its lanes carry the voices, not it --
so that check never fires, and every note output stayed at the mono buffer it
was first built with however wide its pool had become.  `_portsResized` is the
other half of the question.

Proved by `test/voices.js`: two lanes asking for 3 and 5 voices, and a third
with no note clips.  Each lane roots its own pool at the width it asked for; the
component itself runs mono; the note outputs are 6 and 10 slots wide and the
mono lane's is 1; the consumers of those wires come out 6 and 10 and the empty
lane's comes out 1.  Eleven assertions, and the A/B suite flat throughout.

`note` is registered in both registries as well -- payload `notes`, feeding the
`note` port, with a `chop` that lays its repeats out as notes over the same
walk a curve's does, and a block painter that draws the pattern at its own pitch
range rather than over 0..127.  What is NOT built is the scheduling: a note clip
draws and roots a domain, and nothing plays it yet.


## 2026-09-20 -- P3, the DSP: a lane plays its clips

**The scheduler is extracted, not copied.**  `algo/noteSched.js` holds the two
halves of turning a pattern into what voices are doing -- `slotsFor`, which
gives each note a voice so no voice ever holds two at once, and `emit`, which
writes one voice's lane for one sample: the gate's rising edge, the glide ramp,
and the chance and velocity-range rolls that happen once per onset.

`PianoRoll` drives them over its own pattern and its play modes; a Lanes lane
drives them over the note clips on it.  Both get the same answer for the same
notes because it is the same code.  The extraction is proved by not moving:
`seq`, `note`, `chance`, `choke` and the A/B suite are all unchanged across it.

`stepEmit` is the same story for a Beat Seq pattern -- the onset logic that
cannot be `step != last` alone, because a one-step pattern, a loop wrap and a
bounce turnaround all re-enter the same step, so the pass count is what catches
the rest.

**A lane's position comes from the clip spine.**  `phaseOf` is 0..1 of the
content whatever the kind, so trims, regions and repeats work on a note pattern
exactly as they do on a curve and none of it is written twice.  The pattern's
own length turns that back into a position -- beats for a note pattern, steps
for a step one, and that is the only thing that differs between them.

`seq` and `note` are registered in both registries, with block painters that
draw a pattern at its own pitch range and a rhythm at its own velocities.

**Proved in `test/voices.js`**: two lanes at 3 and 5 voices sound 262Hz and
392Hz on their own outputs and neither pitch appears on the other; a step clip
opens a gate on the same port.  100 suites pass and the A/B suite is flat.

**Two mistakes worth recording.**  `onEdit` read `lane` before binding it --
caught instantly, because the component then failed to construct at all.  And
the first version of the step check handed `check` a PROMISE, which is truthy,
so it passed without ever reading a buffer.  That one would have shipped.


## 2026-09-20 -- P3 finished: the editors take their bag from a host

The last piece, and the one I skipped past once: a seq clip that opens the Beat
Seq editor pointed at a Beat Seq's own pattern is a broken feature, not a
detail.

Both editors already funnelled everything through a small number of places --
`BeatSeqEditor` reads through `seq(i)` and writes through `lanePath(i, key)`,
and the roll reads through `rollDraw.pattern` and writes through `notesPath` --
so the seam is those, and nothing else in either file moved.

Each takes an optional `bag`: the path into `config.data` where the pattern it
is editing lives.  Absent, it edits its own component, which is what it has
always done.  `rollDraw.patPath` is the same idea one level up, so the roll
THUMBNAIL follows without being told.

**`bag` and not `at`.**  The first cut reused `at`, which the curve editor
already has -- and there it is an INDEX into the lane's clips, because that
editor edits the whole clip: its region and its length as well as its shape.
Two shapes under one name is how a wrong value gets passed, so the panel hands
over both and each editor reads the one it declares.

**The two payloads sit at different depths**, which is the thing worth a test: a
note clip IS a pattern (`{notes, bars}` against a roll's `{notes, len}`), so the
roll is opened on the clip; a seq clip HOLDS one under `seq`, so the step editor
is opened on that.  `test/lanescomp.js` checks which editor each kind names,
that the curve editor takes no bag at all, and that walking the path for a seq
clip really lands on the pattern.

100 suites pass and the A/B suite is flat.


## 2026-09-20 -- P4: sample clips

**A clip names a file; the file is fetched to the clip.**  That is the only
genuinely new mechanism, and it needed one seam.

`MediaResolve` finds media by walking components and their face elements, and a
Lanes clip is neither -- it is a bag nested `lanes -> clips` deep inside
`config.data`.  So a class may now say where its own media bags are:

    static mediaBags(config) -> [{at, data}]

`at` is the path the decoded values are WRITTEN to, which is what made this
small: `previewEdit` already applies an arbitrary patch path, so the audio
reaches the clip through the mechanism that was already there.  `request` and
`load` grew that one argument; a holder without it behaves exactly as before.

**`_peaks` goes with the audio for a nested bag only.**  Every other holder is a
component, and a component's views draw from its own buffer -- a clip has no
buffer to draw from, so the envelope has to travel with the samples.

**Playback is a resample and nothing more.**  `phaseOf` says how far into the
file the region has reached, so a sample trims, repeats and wraps exactly as a
curve does; `loop` decides only what happens past the END of the file. No paged
window, no grain train, no stretch -- those are Sampler's, and a clip that needs
them is a Sampler wired to a note lane.

**`SampleClipEditor`** is the fourth editor and the smallest by a distance: the
waveform, a rate, a gain and a loop tick.  It draws the peaks itself rather than
through `WaveformPlot`, which reads a COMPONENT's buffer -- bending that view to
take an array would have been a bigger change than the whole editor.  An edit
strips `_samples` and `_peaks` before writing, so a megabyte never lands in the
undo stack.

**A trap on the way.**  `mediaPreview.peaks` returns interleaved min/max PAIRS,
not magnitudes; both painters read them as a flat array first and would have
drawn a waveform at half width with the wrong shape.

Proved in `test/lanescomp.js`: a lane puts out the audio it was handed, never
past what it holds, gain scales it exactly, and a clip whose file has not
arrived is not run at all.  All four kinds are in both registries and each
names its own editor.  100 suites, A/B flat.


## 2026-09-20 -- P5: the mixed lane

The phase that had no new mechanism in it, and one real gap.

**The gap: you could only MAKE curves.**  Every other kind could be played,
drawn and edited, and there was no way to put one on a lane.  `Draw` now makes
whatever the toolbar's kind picker is set to, and that picker is built from
`kindList()` -- so a kind added to the registry appears in the menu with no
second list to keep in step.  `blankClip(kind, at, len, opts)` is where a new
clip of any kind comes from, and it leaves `kind` OFF a curve, since absent
means curve and that is what every clip ever written says.

A curve still starts flat at whatever the lane is already putting out, so
drawing into a gap picks up where the last clip left off.  The other three start
empty -- there is no "what it was already playing" for a pattern.  That is the
kind's own `blank`, which now takes the held value and ignores it where it means
nothing.

**A dropped file becomes its own kind.**  `mediaData` reads the uri's kind: a
sample becomes a reference, a `.skwerl-seq` becomes a step pattern, a curve
stays a curve.  The face element accepts all three rather than `['curve']`
alone.

**The mixed lane itself needed nothing.**  The three paths were already separate
lists filtered by which port a kind feeds, so a lane holding all four sorts them
without a line of new code -- which is the whole argument for `out` living on
the registry entry rather than being a switch somewhere.  `test/lanescomp.js`
now puts a curve, a note pattern, a sequence and a sample on ONE row and checks
that each path holds only its own kinds, and that the lane roots exactly one
voice domain, on its note port, because that is the only port that carries
voices.

100 suites, A/B flat, help complete.


## 2026-09-20 -- the audit, and what it turned up

Joseph asked what had been left undone, done sloppily or hacked.  Reading the
code rather than remembering it turned up five real things, one of them bad.

**Sample playback was written against a buffer shape that does not exist.**  An
audio port is `[voice][channel][sample]`; the first version treated it as
`[voice][sample]`, so `out[vo].fill(0)` replaced the channel arrays themselves
with zeroes and destroyed the port.  Confirmed against the real engine: two
channel arrays in, 128 loose floats out.

**And the test hid it.**  `test/lanescomp.js` built its own buffer by hand in
the shape the code assumed, so it passed green against a fiction.  A test that
invents the thing it checks is worse than no test, and the sample path is
exactly where I wrote one instead of asking the engine for a real port.  It
plays through a real `AudioOut` graph now and checks the port is still a port
afterwards.

**Playback is the SAMPLER's now, not a second interpolator.**  A clip's decoded
channels go into a `SampleWindow.hold`, exactly as `Sampler._load` does, and are
read with `sampleAll` -- cubic Lagrange, the same code, rather than the linear
read written here first.  The window is kept across an edit that does not change
the audio, since building one copies the whole file.

**BeatSeq was never actually moved onto the shared step code.**  `stepEmit` was
extracted and only Lanes used it, leaving two copies of the onset rule -- the
precise duplication the extraction existed to prevent.  Worse, the extracted
version was not equivalent: it derived the cycle from the WRAPPED position, so
it could never see a loop wrap, which is half of what the rule is for.  `stepAt`
now takes the cycle from its caller -- a play head's unwrapped position for a
Beat Seq, the region's repeat count for a lane -- and both drive it.

**GAP was 1 and I had written 2.**  Moving Beat Seq onto the shared constant
would have changed the gate timing of every drum pattern in every project,
silently.  Caught by reading the file rather than by any test.

**The hardcoded bar length is gone.**  Clip placement read `ctx.barBeats` while
note scheduling and sample position used a hardcoded 4, so the two disagreed in
any song not in 4/4.  Both read the signature now, and `update` re-lays a
pattern when it changes.

**Also fixed:** `paintNotes` put a note's time in BEATS on an axis running in
the content's own 0..1, so a note at beat 1 drew a whole content-length to the
right and the block came out empty; a dead branch in `_portsResized` guessing at
a `.gate`/`.voices` buffer shape that nothing has; a second hardcoded 64 in the
editor; and `SEQ.chop`, which had no test at all and now has six.

**The pattern worth remembering.**  The DSP and the data model got oracles,
adversarial cases and A/B on every step.  The UI got careful comments and no
execution.  And the one DSP test written without a real oracle -- inventing the
buffer shape instead of asking the engine -- is precisely where the bad bug was.


## 2026-09-20 -- first browser error

Selecting a Lanes crashed the panel outright: `Cannot read properties of null
(reading 'lane')` in `ui/panels/Lanes.vue`.

Mine, from P2.  The template used to read `v-if="editing"` and I changed it to
`v-if="editor"` when the editor became a lookup rather than a constant.  Those
are not the same guard: `paintOf(undefined)` answers CURVE -- a clip with no
`kind` IS a curve, which is right and is what lets every file written before
kinds existed still open -- so "what would this kind open" is `ClipEditor` even
with nothing open at all.  The guard passed and `editing.lane` threw.

The guard is the CLIP now, not what its kind would open.  A clip deleted while
its editor is up resolves to nothing and the stack comes back, which is what
should happen anyway.

`test/lanescomp.js` pins it: no clip opens no editor, even though a missing kind
is a curve.  That assertion was writable at any point in P2 and I did not write
it, because I was testing the dispatch table rather than the thing that USES it.


## 2026-09-20 -- the kinds become classes

Joseph, on reading the code: *"It seems like you've made some spaghetti code
here with lots of cases rather than a proper OO design with types and
inheritance."*  Correct, and three browser bugs came straight out of it.

The registry WAS a table of the two questions that had occurred to me --
`valueAt` and `chop` -- so every caller that needed a third grew a
`switch (kind)` of its own, and the ones I forgot to write were simply broken:

 - a MIDI file opened into a clip did nothing (`mediaData` knew `sample` and
   `seq`, fell through to curve, and a `.mid` has no `points`)
 - a sample dragged from the library placed itself as a FLAT CURVE carrying the
   sample's name (`onDrop` wrote `points: g.points` whatever the ghost held)
 - a clip being dragged previewed differently from the same clip on a lane
   (the ghost built a Lane carrying `points` alone)

`ClipKind` is a base class now, with `CurveClip`, `NoteClip`, `SeqClip`,
`SampleClip` and `UnknownClip` extending it.  A clip is plain data -- it lives
in `config.data`, goes through Patch, crosses to the worker and is written to a
file -- so a kind is a class of STATICS that operates on that data rather than
one the data is an instance of.  The base declares every question; a kind
answers what means something for it and inherits the rest:

    kind key out media label canChop
    blank barsOf fromMedia        what it holds
    valueAt chop                  what it is worth
    prepare play                  how it sounds
    view                          what a painter reads off it

`ui/clipPaint.js` is the same shape for the drawing half, which stays separate
because a canvas has no business in the worker's bundle.

**`view` is what fixes the preview.**  One function says which payload fields a
painter reads, and BOTH the lane's entry and the ghost on the pointer are filled
from it -- so what is dragged is what lands, by construction rather than by two
code paths agreeing.

**`fromMedia` is what fixes the loading.**  Which kind a library file becomes,
and what payload it makes of it, is the kinds' own business; `mediaData` asks
`kindForMedia(parse(uri).kind)` and has no switch at all.

**`prepare`/`play` took the last two.**  The DSP had `kindOf(c).kind == 'note'`
and `e?.kind == 'seq'`; a lane now calls `e.kind.play(...)` and never asks.

`test/lanescomp.js` covers what was broken rather than what I had just written:
every media kind resolves to its clip kind, each `fromMedia` yields its own
payload and rejects a file that is not one, and every kind publishes the same
fields on the pointer as on the lane -- with an explicit check that a sample and
a note publish NO points, which is what let them be drawn as flat curves.

Also fixed: the roll's Back button, which I had added to the wrong toolbar and
reported as done without looking.  That is the fifth silent no-op from a
string-replace anchor that did not match.

100 suites, A/B flat.


## 2026-09-20 -- reading a file is the kind's too, on the right side

`MThd` is not valid JSON.  Loading a `.mid` into a clip threw on the first byte,
because `mediaData` decided how to read a file:

    const json = kind.media == 'sample' ? undefined : await registry.json(uri)

Which is the same per-kind branch the classes had just deleted, written by me,
one commit later, and wrong: MIDI is binary too.

So a kind reads its own file.  But NOT on the engine's half -- that one is
imported by the worker to play a lane, and pulling `MediaRegistry` and the MIDI
parser into that bundle is the layering the painters are split out for.  The
first attempt did exactly that; the second put `read(uri)` on the UI half, where
the rest of the I/O already lives:

    engine  what it holds, what it is worth, how it SOUNDS, what a painter reads
    ui      how it is DRAWN, which editor opens it, how its file is READ

`paintForMedia(media)` is the lookup a lane uses when a file arrives, and it
reads `media` off the engine half so the mapping is still written once.

`test/lanescomp.js` pins the layering as a property, not just the behaviour:
every kind can be read, and **no engine-half kind has a `read` at all**.  That
is the assertion that fails if this gets undone.


## THE BROWSER PASS -- one entry per thing Joseph found

Five phases of UI were built without opening it once.  This is the log of what
that cost, in the order the bugs surfaced: a numbered entry each, with the
diagnosis, what was rejected, and -- where it matters -- why the tests did not
catch it.  Read it as the record, not as a to-do list.

**WHAT IS STILL OPEN is section 4 at the end, and it is short.**  Every
numbered entry above it says FIXED or states plainly what was left.

Before the numbering started: the panel crash on selecting a Lanes, the roll
crash on opening a note clip (and the same hole in the seq editor), the
curve-only context menu, the wording, the missing Back buttons, MIDI loading,
and the kind-switch spaghetti that caused most of them.

The recurring lesson, three times over: **a test built to fit the code proves
nothing.**  The region tests chose a clip whose `bars` matched the fixture, the
playback test handed the component samples it would never arrive with, and the
DSP tests all picked lengths where two different readings of a number agree.
Each time the fix came with a test that drives the path the UI actually takes.

### 1. A sample clip never got its preview  (FIXED 2026-09-20)

Placing a sample worked; the block drew nothing and `SampleClipEditor` sat on
"Loading…" for ever.

The cause was NOT `mediaBags` -- that is reached and returns the right bag:

    mediaBags: [["data","lanes",0,"clips",0]]   data.src: lib:sample/kick.wav

It was `previewEdit`.  `MediaResolve.load` hands the decoded audio over with

    engine.previewEdit(cid, [['set', [...at, '_samples'], chans], ...])

and `previewEdit` POSTS TO THE WORKER -- `AudioProcessor` answers `comp-edit`
with `graph.onEdit(data)` and nothing echoes back.  So `_samples` and `_peaks`
landed on the worker's copy of the config and never on the UI's.  A Sampler does
not notice because its views do not read the config at all: they load the file
themselves through `mediaAudio.samples()`, which is cached by uri (see
`WaveformPlot.buildDoc`).

**So the UI draws the file, not the config.**  There is already one picture of a
media item per uri -- the library's own preview, built once, memoized for the
session and cached in the store, and a sample's IS a peak envelope
(`mediaPreview.audioPreview` -> `{type: 'wave', peaks, channels, rate, sec}`).
`ui/clipPaint.clipArt(uri)` is the synchronous face of it: a miss starts the
fetch and answers null, and the landing writes into a `shallowReactive` map so
every computed that built a lane from it runs again.  Nothing is decoded twice
and nothing new is decoded at all.

Rejected: a `sentPeaks(key)` beside `sentSamples`, keyed `cid#data.lanes.N.clips.M`.
It works, but it makes the picture a property of the HOLDER when it is a
property of the FILE -- two clips on the same sample would build and keep two --
and it leaves the peaks riding to the worker, which has no canvas.  So the
`_peaks` write in `MediaResolve.load` is gone rather than re-aimed.

**`view` moved with it, from `ClipKind` to `ClipPaint`.**  What a painter reads
is the painter's own business, and only the UI half can reach the library's
picture or the song's beats to a bar.  It was in the engine half because that is
where the kinds were born; nothing in the worker ever called it (`LanesEditor`
was the only caller).  `test/lanescomp.js` pins both halves: *the engine half
does no reading*, and now *does not say how a clip is drawn* either.

That move also fixed the note ghost, which was carrying `beats: clip.len`: a
pattern's `len` is in BEATS when it is freshly read and a clip's is in BARS once
it has landed, so the same notes drew right on the pointer and four times too
wide on the lane.  `NotePaint.view` takes the beats-per-bar as context and
multiplies the content's bars by it.

### 1b. ...and it opened in an editor of its own  (FIXED 2026-09-20)

With the peaks arriving, what they arrived in was wrong: a canvas of this
editor's own drawing a peak envelope, which looked like nothing else in the app
and could not edit anything.  Joseph: *"some sort of viewer that looks custom and
new.  It should be opening in the wave editor.  Get rid of the duplicate code."*

**A sample clip is a media bag** -- `src`, `edits`, `params` -- which is exactly
the bag a Sampler's element holds.  So it opens in `WaveEditor`, the same editor
the library and the Sampler open, and what it takes to feed one moved out of
`WaveformPlot` into **`ui/sampleBag.js`**: `editKey`, `sampleBuf()` (the file with
the edit list replayed onto it), `commit`/`onEdit`/`onParams`/`openSrc`,
`blank()`, and the session's `docFields`/`docOpen`/`docExit`.  Both hosts mix it
in; `WaveformPlot.buildDoc` is down to its paged branch plus four lines.

The engine needed NOTHING.  `MediaResolve.decode` already derives any bag it
resolves through `derive(channels, rate, data.edits, data.params)`, and `wanted`
already folds both into the cache key -- so a clip that carries an edit list is
played with it, by the code that was already there.  That is what makes this the
right shape rather than a convenient one.

Two bars, because they are about two things: the clip's (back, name, rate, gain,
loop) and the editor's own (Open, Save, transport, tools).  No `PanelFile` of its
own -- a second loader beside the editor's would be the duplicate again, which is
the same call `WaveformPlot` makes.  Nothing loaded gets an EMPTY document rather
than a message, since the editor's toolbar is the only way to load one.

A file too long to hold is refused, not paged: a lane plays a clip out of one
buffer (`Lanes.playAudio`), so a paged one would be silent anyway.

`SamplePaint.read` goes through `relinkFields` now, for the reason that module
exists: `src` alone would leave the last file's edits playing over the new
file's samples.  That became live the moment a clip could carry edits.

### 1c. ...and the block draws the AUDIO, not a likeness of it  (2026-09-20)

The first cut had the block drawing the library's picture of the file.  Joseph:
*"the clip on the lane MUST display the actual audio."*  He is right, and for a
better reason than looks: a picture that comes from the file is drawn whether or
not the DSP ever got the audio, so it cannot be believed.

So `SamplePaint.view` reads **`MediaResolve.sentPeaks(key)`** -- the envelope of
the very arrays that went to the worker, edits and values already applied by
`sampleParams.derive`.  What you see is what is played, and an empty block means
the audio never got there, which is worth being able to see.  The key is the
holder key the fetch already tracks the bag under, `cid#data.lanes.N.clips.M`;
`bagKey(cid, at)` states it once and `LanesEditor.laneSpecs` hands it to the
painter.

`clipArt` stays as the FALLBACK, and only the pointer uses it: a clip being
dragged is not in the config, so nothing has fetched for it, and what it will
play when it lands is exactly that file.

### 1d. Audio in a lane did not play at all  (FIXED 2026-09-20)

Two bugs, one symptom.

**A file dropped on a lane never became a clip.**  `mediaData` returned the
payload and the bar count and no PLACEMENT -- no `at`, no `len`.  Every reader of
a lane skips a clip with no length (`laneClips`, `Lanes.onEdit`), so what landed
was invisible on the lane and silent, while `mediaBags` -- which does not filter
on length -- went and fetched its audio anyway.  A curve had the same hole and
the same symptom.  `clipKinds.clipFrom(kind, load, bars)` is where that shape is
stated now, beside `blankClip`, and it is tested.

**And nothing tested the path the audio really arrives by.**  The playback test
handed the component a clip that already held its `_samples`, which is not how a
browser ever gets there: the clip lands with a `src`, the main thread fetches,
and the audio arrives LATER as an edit on a path several levels into `data`.
That is the whole of what `mediaBags` exists for and it was uncovered -- so a
patch that stopped reaching the clip, or a rebuild that stopped noticing, would
have gone unseen.  Now covered end to end, through a real graph: silent before
the edit, playing after it.

What was NOT the bug, checked rather than assumed: the DSP (plays when handed
audio), `Patch.apply` through array indices (reaches the clip), the face
elements shadowing the bag in `MediaResolve.walk` (a Lanes publishes `curve`
with no `data`, so nothing is shadowed), and the enumeration itself (a probe
through `projectErrors` showed the clip reached as a holder, `data === clip`).

### 2. `PanelFile(lead)` warned in SampleClipEditor  (FIXED 2026-09-20)

`lead` is not one of PanelFile's props (`open`, `save`, `openTitle`,
`saveTitle`), and the component renders a fragment, so Vue could not fall it
through.  I copied it from a toolbar that had one.

Worse than the warning: there was no `@open`, no `@save` and no `MediaGallery` in
the template at all, so the pair was dead chrome.  Moot now -- the pair on the
bar is `WaveEditor`'s, and this editor only answers its `@browse` with the
gallery (see 1b).

### 3. The note DSP read a clip's length as a payload's  (FIXED 2026-09-20)

`NoteClip.prepare` and `NoteClip.play` both computed the content's length with
`NoteClip.barsOf(clip, beats)`, which is the reader for a freshly loaded
PAYLOAD -- it divides `len` by the beats in a bar.  A placed clip's `len` is
already in bars, so a 4-bar pattern at 4/4 came out as 1 bar: only the first
bar's notes sounded, stretched over the whole clip.  A 1-bar clip was right by
accident, which is why the mixed-lane test did not catch it.

Both read `ClipKind.units` now -- the content's own length, which is the same
number the roll lays its grid out against, so the two cannot disagree again.
See 1h, which is where this was closed.

### 1e. A repeated clip: stretched, then silent  (FIXED 2026-09-20)

Joseph dragged a working sample clip out to five bars.  The repeat lines were
right; the waveform was one copy stretched across all five; and it stopped
playing.  Two unrelated bugs, both mine, both from the same habit -- writing a
second path instead of joining the one that was already there.

**Stretched.**  `paintWave` walked pixels straight across the rect.  Every other
body goes through `Lane.samples`, which folds each column into the play region
-- that fold IS the repeat, the trim and the offset, and it is what the whole
module is built around.  The walk is now `Lane.phases`, which `samples` uses too
so there is one statement of it; `paintWave` reads the peaks through it and
takes the min/max over the stretch a column covers rather than one sample out of
the middle of it.

The same question caught two more.  `body` is drawn once for the rect and
`overlay` once per REPETITION -- clipPaint says so in its own header -- and a
note and a step sit at their own `t`, so they were bodies that should have been
overlays: a repeated note or seq clip drew its content in the first repetition
and nothing after.  Both moved, both now skip what is outside the play region
(`lane.inLoop`), and the ghost draws both halves since it is one copy of the
thing on the pointer.

**Silent.**  The audio arrives as an edit on the clip -- and a clip list is
written back WHOLE, because clips move within it, from a UI copy that has never
held a sample in its life.  So moving or resizing any clip threw the audio away,
and nothing fetched it again: `MediaResolve.held` still said it had been
delivered.  Played once, then never again.

So the component HOLDS its audio now, keyed by what the fetch was asked for
(`src` + edits + params, the identity `wanted` uses), and re-attaches it to a
clip that arrives without it -- the same relationship `winOf` already had with
the windows built over it.  Pruned on every edit, since it is megabytes a clip.

And a third, found while proving the second: `playAudio` cleared only the lanes
it was about to play, so a lane that stopped having sample clips went on
emitting the last block it wrote for ever.  Every audio port is cleared now.
The curve and note paths write every sample either way, which is why this could
only ever have happened here.

### 1f. The loop range in the editor IS the clip's region  (2026-09-20)

Asked for: editing the loop range in the sample editor changes the loop range on
the lane, and nothing else about the clip.

It is the same two numbers the curve editor's markers move -- `off` and `span`,
a window into the content that the clip loops -- so nothing new was invented for
it.  `WaveEditor` gained a `loopRange` prop (shown as its selection) and a
`loop-range` emit, reported when the selection SETTLES and never mid-drag: a
drag's every frame would be an undo entry apiece.  `at`, `len` and `bars` are
untouched -- where the clip sits and how much lane it covers are its edges.

**The selection IS the region.**  The first cut reported it only while "Play
only the selection" was on, the thinking being that picking a stretch to
normalize should not quietly change what the clip plays.  Wrong trade: a clip
editor's markers ARE its play region, and dragging one and having nothing happen
is the worse surprise by a distance -- which is exactly what Joseph hit
(2026-09-21: *"editing the loop markers still does not have any effect"*).
`only` decides what THIS editor's transport plays and nothing else.

Named `loopRange` and not `play` or `region` because `WaveEditor` already has a
`play()` and a `region()`, and a prop by either name silently shadows one.

**And the fork that made it work.**  A region is measured in bars of the
CONTENT, and `SampleClip.barsOf` said one bar for every sample whatever its
length -- so half way into the content was half a BAR in, and a sample shorter
than that had already finished.  Measured, not assumed:

    region = the second half of the content, 120bpm 4/4
      file fills the bar (2s):       peak = 1     <- plays the selected half
      file is 0.1s in a 1-bar clip:  peak = 0     <- past its end

Joseph picked: **a dropped sample's length comes from the file's duration** at
the project tempo.  Drop a two-bar break, get a two-bar clip.  That makes the
clip's content the FILE, which is what every other thing here is measured
against -- the waveform fills one repetition, the repeat lines mark real
repeats, and a selection names the audio it looks like it names.  Not rounded to
a musical length: a one-shot is as long as it is, and a loop recorded in time
already lands on one.

The duration comes from the library's own preview (cached, and it already
carries `sec`), which is I/O -- so the question is answered by the UI half,
`ClipPaint.barsOf(uri, load, ctx)`, which hands straight to the engine half's
payload reader for every kind whose length is in what was read.  Same seam as
`read` and `view`.

Clips saved before this keep the length they were saved with; nothing rewrites
them.

### 1g. ...and the region is ONE mechanism, not four  (2026-09-20)

The first cut of the above did the conversion in `SampleClipEditor` -- fractions
of the file, worked out by hand -- while `ClipEditor` did its own in curve bars,
and the roll and the step editor had none.  Joseph: *"this should not be
implemented ad hoc for each type but consistently."*

`off` and `span` are in bars of the content, and **no editor marks a region out
in those**: a curve editor has t over 0..1, a piano roll has beats, a step editor
has steps, a wave editor has frames.  Every one of those is LINEAR in the phase
-- the content is the thing the phase runs over, by definition -- so there is
one conversion and one number per kind:

    clipKinds.ClipKind.units(clip, ctx)    how long the content is in ITS units
      CurveClip   1                        it IS 0..1 of itself
      NoteClip    bars * ctx.beats         beats
      SeqClip     seq.steps                steps -- no region since 2026-09-26
      SampleClip  ctx.frames               the audio's own frames

    clips.regionOf(clip, units)            -> {from, to} in those units
    clips.regionTo(clip, range, units)     -> the {off, span} to commit

`regionTo` is the only writer, so the shortest-region rule lives in it rather
than in each editor's drag maths.  `ClipEditor.onMarker` lost its hand-written
clamping and now reads the same as the wave editor's selection does; the wave
editor reports FRAMES rather than fractions, because frames are what a selection
in it is.

`units` is not in `clips.js` and the conversion is not in `clipKinds.js`, on
purpose: the placement calls into the kinds and a kind never calls back out (see
the header of each).  The kind answers one number; the placement does the
arithmetic.

`test/lanescomp.js` runs all four through the round trip -- set a region in the
kind's own units, read it back in them, and check the phase the DSP stores.

### 1h. ...and all four editors have one  (2026-09-20)

**The roll** already drew a pair of loop markers -- wired to the PianoRoll
component's `start` and `end` inputs, which a Lanes lane does not have, so on a
clip they sat at 0 and 1 and dragging one wrote to a port that was not there.
They move the clip's region now, through the same pair everything else does.

Getting there turned up a bigger one.  A roll lays out in BEATS, and it read the
length of what it is drawing from `pattern.len` -- which on a clip is how much
LANE the clip covers.  So a one-bar note clip was drawn as a grid one beat long
with four beats of notes running off the end of it, and every write of a length
(the three time ops, the length field, ×2) would have put a beat count into the
clip's own `len` and moved its end on the lane.  `patBeats` is the read and
`lenOp` is the write; both go through the kind.

**The step editor** had no region control at all.  It has two step fields now --
first and last, 1-based, as the steps are counted everywhere else on that bar --
shown only when it was opened on a clip.  Not markers: a step pattern is a row
of numbered cells and a range of them reads better as two numbers than as
something to drag.  It needs the CLIP and is opened on the pattern inside one,
so the panel hands it `clipAt` (see ui/panels/Lanes.vue).

**And the DSP agreed to the wrong thing too.**  `NoteClip.prepare` and `play`
measured the content with `barsOf`, the reader for a loaded PAYLOAD, which
divides `len` by the beats in a bar -- so a four-bar pattern was squeezed into
one and only its first bar sounded.  A one-bar clip was right by accident, which
is why the mixed-lane test never saw it.  Both read `units` now, which is the
same number the roll draws against, so the two cannot disagree again.  This was
OPEN item 3; it is closed.

### 1i. The stack opens where it was left  (2026-09-21)

Both ways, and one of them was never kept at all.

The timeline window has been an editor pref since the clips work, written 400ms
after a pan or a zoom settles -- and `unmounted` CLEARED that timer.  Opening a
clip is what unmounts the stack, so panning and then opening a clip threw the
position away every time; the save only ever landed if you sat still for
almost half a second first.  It is flushed in `beforeUnmount` now, where the
component is still up and an edit still has somewhere to go.

The vertical scroll was not kept at all.  Same pref, same debounce, restored on
mount after a tick -- setting `scrollTop` against a box with nothing in it yet
clamps to zero.

### 1j. The DSP and the picture disagreed about what a region MEANS  (FIXED 2026-09-21)

*"Moving the loop region now displays the correct part of the wave in the lane…
however, it's not playing the right region.  Worse, when I set the loop region
back to the original positions, the sample no longer plays at all."*

Two readings of one field, and they only agree by coincidence.

`paintWave` indexes the peaks BY PHASE -- the region is a share of the file.
`playAudio` turned the phase into SECONDS at the tempo and then into frames --
the region is a stretch of musical time.  Those are the same number exactly when
the clip's `bars` equals the file's length in bars, which is what a freshly
dropped sample gets (see 1f) and nothing else does: not a clip saved before that
change, not one whose tempo has moved since, not one with a `rate` on it.  Off
that calibration, the picture showed one part of the file and the DSP played
another, or -- with the region past where the file ends in musical time -- played
nothing at all.

So `playAudio` reads the region the way the picture does.  `off`/`span` over
`bars` give WHERE in the file and HOW MUCH of it; the tempo says how often the
clip starts over and never how fast to play, which stays the file's own rate
times `rate`:

    const from = offOf(c) / b * n            // region start, in FRAMES
    const room = clipSpan(c) / b * n
    const pos  = from + intoOf(c, x) * beats / bps * rate * c.rate

`intoOf` is the inner half of `phaseOf` -- how far into the current repetition,
in bars -- exported rather than written again.  With no region (`off` 0, `span`
= `bars`) this is the old expression exactly, which is why the A/B is flat.

**Why the tests missed it.**  Both region tests set `off` and `span` BY HAND on
a clip whose `bars` was chosen to match the file -- the one calibration where
the two readings coincide.  So a DSP measuring in musical time and a painter
measuring in frames looked identical, and the round-trip test above proved only
that `regionOf`/`regionTo` invert each other, which they did.

The test that was missing drives the path the UI takes: a file that is NOT a bar
long, a region asked for in FRAMES through `regionTo` exactly as the editor asks
for it, and then the audio checked. It fails against the old mapping -- verified
by reverting the mapping in the mirror and watching it go red -- and passes
against the new one.

### 1k. A sample clip is as long as its sample, and STAYS that way  (2026-09-21)

*"The clip audio spans more time than the audio actually takes to play… it plays
at the correct rate but the visual is wrong and there's a gap in the audio."*

The content of a sample clip IS the file, so its length is the file's.  1f
wrote that at the drop -- and a musical length goes stale the first time the
tempo or the clip's `rate` moves, and a clip saved before 1f never had it at
all.  Then the content is a bar while the audio is half of one: the waveform is
drawn across the whole repetition, the audio stops half way through it, and the
rest is the gap.

So it is SETTLED rather than trusted.  `Lanes.settleBags(config, bags, ctx)`
answers with the ops that put a stale clip right, `MediaResolve.settleMedia`
asks every class that has such a hook -- reusing what `mediaBags` already
declares, with the frame count of what was actually fetched -- and `App`
applies them TRANSIENTLY, because a fetch landing is not something the user did
and an undo entry for it would be a step that appears from nowhere.

The region moves with it: `off`/`span` are written against the content's
length, so a rescale keeps the same window of the same audio in the new number.

Joseph picked this over keeping an independent repeat period.  The cost is
stated: there is no "fire a short one-shot once a bar" -- a sample clip repeats
its sample end to end, and one hit a bar is one clip a bar.

**Why the tests missed it, again.**  Every DSP test chose a clip whose `bars`
matched its fixture's length.  The check that would have caught it measures the
SILENCE: a clip as long as its audio is quiet for none of its length, and one
twice that long is quiet for half of every repetition.  That is the gap, as a
number, and it is in the suite now.

### 1l. Snapping the markers, and an undo that did nothing  (2026-09-21)

**A grid for the markers.**  `WaveEditor` has a snap toggle and a division
select now, and the grid is drawn where it falls.  MUSICAL, at the project
tempo -- a range in a sample is nearly always a range of beats, and a marker a
few frames off one is a marker in the wrong place.  Snapped in the EDITOR and
not in the view: what a step is worth is the tempo's business and `WaveView`
counts in samples, so it is handed the line positions and draws them
(`gridAt`).  Hidden past a few hundred lines across the view, which is a grey
wash and a wasted frame.  Both settings are the editor's own and are not kept
between openings.

**Undo did nothing** -- two reasons, and the second is the one that mattered.

The markers never followed the data.  The region was seeded into the selection
on LOAD only, so an undo landed on the clip and the editor went on showing
where the markers had been put.  `loopRange` is watched now, and the whole clip
is no selection at all, so an undo back to "no region" clears them.

And the session's stack was on the CLIP.  `docBag` was `this.clip` where every
other sub-editor uses the component's data -- so anything that writes a clip
back whole took the stack with it, and by the time Ctrl-Z asked there was
nothing there.  It would also have been saved inside the clip and copied along
with it.  It is on `comp.data` now, and the STAMP names the clip instead, since
the bag no longer does.

### 1m. The wave editor: two pairs of markers, one grid  (2026-09-21)

Five things, and the middle one is the shape of the rest.

**The markers draw over the wave.**  `drawSel` split in two: the wash stays
behind the samples, where a tint reads as part of the picture, and the lines
and their tabs go in front, where what is aimed at belongs.

**The play region is its OWN pair of markers.**  It was the selection -- so
marking out a stretch to normalize moved what the clip plays, and the two
things a wave editor is for were one control.  `WaveView` takes a `loop` range
beside `sel`, draws it amber with a flag at each end, grabs its edges before
anything but a fade knob, and reports `update:loop` / `loop-done`.  The
selection went back to being what an edit acts on.

**And the Sampler's face markers moved into the editor with it.**  That face
declared `range: ["start","end"]` and the plot's SELECTION dragged those two
inputs -- the same conflation, one layer over.  The face draws them as markers
now (a readout, which is what a face is) and the editor moves them, through the
same `loopRange` / `loop-range` pair a sample clip uses.  So one mechanism
serves both, which is what Joseph asked for.  `WaveformPlot` lost its
`onSel`/`onSelDone`/`was` drag entirely.

**One grid.**  The decorative 7x7 grid is off in the editor, and the RULER
draws the musical grid rather than a seconds scale of its own -- there were
two sets of lines and a third set of numbers, none agreeing.  `gridAt` carries
`{at, label}` now and bars are named; a grid too fine to draw falls back to
bars, so the scale never goes blank.

**Alt frees the pointer.**  The view puts `{free: e.altKey}` on the gesture and
the editor's snap reads it, the way every other editor here does it.  Both
pairs of markers go through one `snapRange`.

**The tools are a dropdown.**  `SAMPLE_MODES` beside the other tool tables, a
`Select` drawn from it, and 1-5 pick them -- the same control and the same
digits as the curve editor and the roll.

### 1n. ...and the checkers were checking nothing  (2026-09-21)

`@sel-done="onSelDone"` was left bound after the method went.  Vue resolves a
template name at RENDER time, so it built clean and warned only once the editor
was on screen -- the second binding-to-a-missing-name bug in two days.

**`test/tools/tplcheck.mjs`** is the sibling of refcheck: that one reads what a
script CALLS, this one what a template BINDS.  It existed already -- written in
an earlier session and left in a scratch directory, where it sat through both
of the bugs it finds.  A checker outside the tree is a checker nobody runs.

Worse: **`test/check.sh`**, because all three take their files as ARGUMENTS,
and run with none they check nothing and say nothing about it.  They had been
run bare all session and reported as clean on the strength of empty output.
The script passes the tree and prints how many files each read, so an empty run
and a clean run cannot look the same again.

Running it properly immediately found a real one: the bulk delete that removed
`WaveformPlot`'s old range-drag had taken `onLoopRange` with it, and the
template still bound it.  It also turned up thirty false alarms from impcheck
not knowing `export const A = 1, B = 2` or `export async function *gen`, which
are taught to it now -- a checker that cries wolf is one nobody reads.

### 1o. Samples stopping, and blocks flashing  (FIXED 2026-09-21)

*"Samples in Lanes just stop playing for some unknown reason.  A page reload
brings them back.  Adding a new sample to the lane also makes them play again."*
and *"adding or removing a sample causes all the other samples to flash,
redrawing incorrectly for a moment."*

Two symptoms, two causes, and the second explains why the first LOOKED random.

**The holder key was the clip's PATH.**  `cid#data.lanes.N.clips.M` -- an index
in a list, and a list moves.  Adding a clip renumbers every clip after it, so
every one of their keys went stale: the old ones swept out of `held`/`sent`/
`drawn`, the new ones fetched afresh.  That is the flash -- each block loses its
envelope and, for the moment before the new fetch lands, `sentPeaks` under the
new key still holds what the clip that USED to be at that index looked like.
And it is why adding a sample made the others play again: the sweep-and-refetch
re-delivered audio to everything that had moved.

A bag is keyed by WHAT IT WANTS now -- `cid#src#edits#params`, which is
`bagKey(cid, data)`.  Two clips on one file are one holder, which is what they
should always have been: one decode, one envelope, and the fetch writes it to
every path that asked (`load` takes a list of them).

**And a worker rebuild was invisible.**  `AudioProcessor` tears its graph down
and builds it again; it posts `rebuilt`, and `AudioEngine` answered by
re-subscribing the message indices -- *"the rebuilt components know nothing of
what the UI was watching"*.  True, and they know nothing of what it had FETCHED
for them either, which nothing answered for.  `held` is a claim about a worker
that no longer exists, so every sample and every table stayed missing until
something changed a `src` or the page was reloaded.

`forgetHeld()` on `rebuilt`, then resolve again.  `sent` and `drawn` are kept:
those are this side's own caches and a rebuild over there says nothing about
them, so the re-send costs no decoding.

What was NOT the cause, checked rather than assumed: the worker losing
`_samples` to an edit.  A probe put a clip list rewrite, a whole-`lanes` rewrite
(which is what adding a lane does) and a following edit through a real engine --
the audio survived all three, which is `Lanes.got` doing its job.

### 1p. The band selects CLIPS  (2026-09-21)

A rubber band in the stack picked the POINTS the box covered -- the shapes
inside the clips -- which is the clip editor's gesture, not the stack's.  It
takes clips now, and the points inside a block stay the business of the view
that has no clips in it: `hasClips()` is what tells the two apart, and it is
already there.

The rules are the grid's, because Joseph asked for the grid's and the grid is
where they are written down (`components/SelectGridAction`,
`GridSelection.addSelect`, `docs/Mouse_Input.md`):

  - overlap, not containment -- a box that touches a clip takes it
  - ADD and never remove, so a band cannot undo part of a selection
  - Shift keeps what is selected and adds to it; a plain drag replaces
  - the header strip counts as part of the block, being the widest part of a
    narrow clip and the part you would aim at

One rule was missing on the CLICK, too: Shift-clicking a clip REPLACED the
selection where the documented rule is that Shift extends it.  So a clip could
be added to a group by band but not by clicking.  Ctrl-click already toggled,
and Ctrl-drag already copies -- those were right.

### 1q. A face row with no port behind it  (FIXED 2026-09-21)

`Port` warned that its `config` was undefined: the face was drawing `audio8` on
a component with eight lanes.

Two answers to "how many strips".  `growCount` reads `data.order.length`; the
KEYS are `stripKeys`, which is `orderOf` -- the slots in `order` that `lanes`
really holds.  `buildConfig` names the ports from the keys and `expandStrips`
counted the rows with `stripsFor`, so an `order` naming a lane that is not there
made one more row than there were ports, and that row's port element asked for
one that was never built.

Fixed on both sides.

**The face counts the KEYS** wherever a class hands them over: they are what
named the ports, so counting anything else can draw a row without one.  A class
with no `stripKeys` of its own still gets the SPARE -- a strip with a port and
no data behind it yet -- because `stripKeys` falls back to exactly the list
`stripsFor` produces.

**And `order` is put back in step on the way in** (`upgrade.fixLaneOrder`),
since a project carrying the disagreement would go on carrying it.  A lane
nothing names is appended rather than dropped: it owns ports, and losing it
would take wires with it.

Both are tested, and the face check was confirmed to go red against the old
count before it was kept.

### 1r. One lane's audio coming out of another  (FIXED 2026-09-21)

*"A sample sounding on one lane causes some distortion on the next lane."*

`SampleWindow.sampleAll` writes as many channels as the WINDOW holds and no
more, and the scratch buffer it writes into is ONE array shared by every lane
(`this.chans`).  `playAudio` then read `buf[ch]` for every channel the PORT has.
So a mono clip wrote `buf[0]` and left `buf[1]` holding whatever the last stereo
clip had put there: one lane's right channel was another lane's right channel.
With nothing else playing, the same clip was simply silent on the right.

The read fans instead -- `buf[ch < nch ? ch : nch - 1]`, where `nch` is what the
window actually holds -- so a mono file is CENTRED, which is what mono means.

Fanned at the READ rather than by widening the window, which is how the Sampler
avoids this (it holds its window at the port's width and duplicates at load, see
`Sampler._load`).  Reading it here keeps a mono sample at half the memory.

Tested with a mono clip on the lane beside a stereo one, and the test confirmed
to go red against the old read before it was kept.

### 1s. A wheel zoom cleared the clip selection  (FIXED 2026-09-21)

The selection is held as indexes into the entry list, and an index only means
anything while that list still names the same clips in the same order.  The
guard for that was the ARRAY'S IDENTITY -- "dropped whenever the host hands over
a different `lanes`".

But `lanes` is a computed built from the view, so a zoom, a pan or a resize
hands over a new array naming exactly the same clips.  Every one of them
dropped the selection.

It is a VALUE now: `entryStamp`, the addresses the entries name.  A zoom rebuilds
the array and the stamp is unchanged, so the selection stands; an edit that
splits, merges or deletes a clip changes it, and the selection lapses as it
should.  Computed, so it costs one pass per rebuild rather than one per entry
per frame -- `clipPicked` is asked for every block that is drawn.

The fuller answer is to select by ADDRESS rather than by index, as the grid
selects by component id, and then nothing lapses at all.  That is a bigger
change than this bug needs and is not done.

### 1t. A multi-clip move flashed back on drop  (FIXED 2026-09-21)

A commit is a worker round trip, and the prop still says where the clip WAS --
so the view holds the committed placement until the echo lands (`pendClip`, the
same trick a committed shape uses).

It held ONE clip: the one under the pointer.  A move carries every selected
clip, and the drag draws the rest by a DELTA (`dn`, `drow`) which lives on the
drag and dies with it -- so on release the others fell straight back to the
prop, the old position, until the echo arrived.

`pendClip` carries the group and both deltas now, and `dragSpan`/`rowIdx` apply
them exactly as the drag did.  A copy still holds nothing: the originals do not
move, and what comes back is a new clip the prop will say so about.

The staleness check split out of `pend(i)` so both halves retire on one signal,
and the method that holds it is `pendNow` -- `pending` is the Map of committed
SHAPES this view already had, and an instance field WINS over a method of the
same name, so the method was simply not there and the first draw threw.

`refcheck` looks for that now: a name used as both a field and a method, which
is the same silent shape as a method nobody wrote.  Watchers are excluded --
one is named for the thing it watches, so `hover()` beside a `hover` field is
how a watcher is written.  The tree is clean of the rest.

### 1u. A shadow behind every repeating clip  (FIXED 2026-09-22)

The lane's background going dark from some x rightwards, changing whenever a
clip was added or removed, was `paintHold`.

A HOLD is what a curve puts out past its own end: 45% black over the stretch
of window the curve does not cover, because out there the plot draws a flat
line in exactly the colour of real curve and a press lands on t=1.  It is
asked of the axis -- `a.start < 0` and `1 < a.end`.

A CLIP's axis is the slice of its curve the window covers, and that runs past 1
the moment the clip is longer than its curve: a 5-bar clip on a 1-bar curve has
`axis.end` 5.  So a repeating clip was read as a curve ending after its first
repetition, and the hold shaded from there to the end of the row.

The row takes its reference lane from its FIRST entry (`on[0]`), which is the
one every entry shares a VALUE axis with.  Sharing a value axis says nothing
about the time axis, so which clip happened to be index 0 decided whether the
shadow was there at all -- and adding or removing a clip renumbers them.

A row of clips has no hold: what it puts out past the last clip is the gaps'
answer, drawn as the dashed line it is (`paintGaps`).  So the call is guarded
by `hasClips()`, the same test paintGaps is already keyed on -- one of the two
draws, never both.

### 1v. Moving one marker snapped the other  (FIXED 2026-09-22)

`snapRange` snapped BOTH edges of whatever range it was handed, so touching the
start marker pulled an end marker that had been placed off the grid onto it --
and the drag emits on every move, so it happened on the first pixel.

The gesture is the only thing that knows which marker is moving, so it says:
`meta.hold` names the edge that pivots, beside the `free` that Alt already
travels in.  A NAME and not the pinned value, because the two are equal the
instant a drag collapses the range, and an edge dragged past the other one
changes which side of the ordered payload it is (the selection's edge drag
names it after the min/max, the loop's before it -- a loop marker cannot cross).

The moving edge is then kept a step clear of the pin rather than clamped to it:
a snap that lands on the pin is a range nobody can grab an edge of again, and
one that lands past it would swap the two.  A range drawn out from nothing pins
nothing -- both its ends are that gesture's own and both still snap.

### 4. STILL OPEN

Never exercised in a browser at all: the reorder grips, the `+` button, the kind
picker, lane delete, and the resize-grip rule (`canShrink`).

Built and tested but never SEEN: everything in 1f-1t.  The conversions, the
placements and the audio are pinned by the suite; not one pixel of the region
markers, the wave-editor grid, the tool dropdown, the clip band or the
multi-clip drop has been looked at.  The gestures least likely to be right are
the ones sharing a pointer path -- the loop markers against the selection and
the fade knobs in `WaveView`, and the clip band against `hitCurve`.

Left deliberately, each stated where it was decided:

 - the lane BLOCK draws the library's picture of a file until the fetch lands,
   so a clip's own edits do not show until then (1c)
 - a sample clip repeats its sample end to end; there is no "one-shot once a
   bar" (1k, Joseph's call)
 - the piano roll and step editor take a region but neither redraws the play
   window over the notes or the steps (1h)
 - `WaveEditor`'s snap toggle and division are not persisted between openings
 - clips are selected by INDEX with a stamp guard; selecting by ADDRESS, as the
   grid selects by id, would drop the guard entirely (1s)

And the one loose end from the build: `src/audio/Automation.js` is still in the
tree, `retired` and out of the palette, because `test/grow.js` is written
against it as the only component that grew implicitly on a wired output.


## 2026-09-23 -- the face, drawn as the panel draws it

The face had never stopped being Automation's.  Three things, all in the
lane's two face elements:

 - **Each clip drawn by its kind.**  The face sampled the lane's CURVE value
   across the song, so a sample, note or sequence clip -- which has no curve --
   was a line along the bottom, and a gap was the value held over it.  It now
   does what the panel does: a spec per clip (`clipPaint.clipSpec`, which the
   panel's `laneSpecs` now builds from too), a `Lane` in the clip's rect, and
   the kind's painter.  Nothing is drawn between clips.
 - **`overlay` split from `handles`.**  The painters' `overlay` was content for
   a note or step clip and edit handles for a curve, so the face could not draw
   notes without drawing breakpoints.  A curve's points, bends and Bezier
   handles are its `handles` now; the panel and the drag ghost draw both, the
   face draws `overlay` alone.
 - **A clip on the panel's grey.**  Each clip sits on the plot background the
   panel paints (`curvePaint.paintPlot`, `#161616`), against the face's black,
   rather than in an outlined frame.
 - **The name over the plot.**  Full-width previews, the name in white in the
   top left corner of each (`overlay: true` on the text element), taking no
   pointer so a drop there still lands on the lane.

And two wrong-lane bugs the name exposed, both in HEAD:

 - `faces.stripEl` called an element's computed fields with the ROW alone, and
   `data.lanes` is by SLOT -- so after a reorder a row read another lane's name
   and clips.  It passes the key as a third argument now.
 - The name label had no `index`, so an unnamed lane asked what STRIP 0 was
   wired to: every one was called after the first lane's destination.  And
   `TextCtrl` indexed into the name as if it were a list, so a named lane read
   one letter of it.


## 2026-09-23 -- adding, deleting and reordering lanes

 - **One lane at a time**, and a new Lanes starts with one.  One lane already
   filled a whole row of the face; the pairs rule was only ever about the face
   not having half a row empty, and it may.
 - **Through the grid, both ways.**  The editor's `+` wrote the lane into the
   bag itself, so the box grew over whatever was under it.  It asks the grid
   now (`insStrip`), which pushes the neighbours along or says there is no
   room -- `Grid.resize` and `makeRoom` already did exactly that for every
   other way a component grows.
 - **A delete takes its own lane's ports and wires, and nothing else.**  Both
   halves of the shared strip delete were walked by POSITION -- `stripEdit`
   took the TOP strip's ports, `stripWire` slid every wire above the hole onto
   its neighbour's port -- which is right for a component that names its strips
   by row and wrong for one that names them by slot.  Both now honour
   `stripKeys` where a class declares it.
 - **The grip's rule is the grip's.**  `Lanes.canShrink` refuses to let the
   resize grip drag away a lane with clips or wires, checking the lanes at the
   END.  `Grid.resize` asked it on a delete too -- after the delete had already
   taken the wires off -- so a lane survived its own delete with its outputs
   disconnected.  It is asked only when no explicit edit names the strip, and a
   delete that fails now puts its wires back.
 - **There were two `delLane` methods.**  The second silently replaced the
   first, so the grip's right-click deleted whichever lane was SELECTED.
   `keycheck` does not see duplicate METHOD shorthand, only `key:` entries.
 - **Reorder is shown before it is made.**  `order` returns the order the drop
   would make while a lane is in hand, so the whole stack moves under the
   pointer; Esc forgets it.  After the drop it returns what the drop WROTE
   (`pendOrder`) until the component's own order moves -- the worker echo,
   which otherwise showed the old order for a frame.  Traced both ways:
   `ABC / 012` then `BCA / 120` without the hold, `BCA` throughout with it.  The drop row is read off the label elements -- the
   row-height arithmetic assumed the ruler was a lane tall and landed every
   drop a row short.
 - **The panel's borrowed names and value scales were asked by row.**  `dest`
   and `laneName` passed a row where `stripDest`/`stripLabel` want a slot, so
   after a delete or a reorder a lane was named and scaled after another.


## 2026-09-23 -- Fit to length

Clip menu.  Every picked clip made exactly ONE time round of what it plays:
`len = spanOf(c)` and the phase back at the loop's start (`clips.fitClip`).
One rule for every kind, because `off` means one of two things by whether the
clip has a window of its own: with a `span` the loop is `[off, off + span]` and
starts at `off`, which stays; without one the loop is the whole content (a
curve's shape, a sample's document loop) and `off` is only the phase a trim
left behind, which goes to zero.  A clip that grows is resolved against its lane
by `place`, like any placement; several clips fit as one undo step.


## 2026-09-23 -- one way to draw a clip

`clipPaint.drawClip(ctx, spec, rect, {hue, bipolar, logTime, buf})` draws a
clip's CONTENT into a rect: the kind's painter, the body once and the overlay
once per repetition, no handles.  It is how a clip is drawn everywhere but the
lane editor itself, which adds handles, the frame and the header on top:

 - the Lanes face (`Curve.renderClips`), on the panel's grey
 - the clip on the pointer (`LaneView`'s ghost)
 - the library's preview of anything a lane can hold -- curve, sequence, MIDI,
   sample, sample document (`MediaPreview.clipOf` reads the file as the lane
   would, `drawAsClip` draws it, in the lanes' cyan)
 - a Curve component's own face, in its own hue -- the curve painter's colours
   were already exactly the ones it drew itself in

`MediaPreview` keeps drawing of its own only for what no lane holds: wavetables,
EQ settings, whole Automation stacks, recordings.  Its curve, MIDI and sequence
drawers are gone.

Three reading bugs this turned up, all in what a lane is handed:

 - `SeqPaint.read` expected one bare sequence; a `.skwerl-seq` is a LIST of
   them.  Every real one read as nothing and could not be dropped on a lane.
 - `NotePaint.read` handed over the pattern's `len`, which is beats; spread
   onto the clip it became the clip's length in bars -- a two-bar MIDI file went
   down eight bars long, four repeats.  Its length comes from the notes now.
 - `CurvePaint.read` took no curve that carried only its document.

And the Media panel opened a `.skwerl-samp` in the sample editor as audio; it is
previewed now.

**MIDI into a note clip** (same day) threw: `PianoRollEditor.applyImport` is
bank machinery -- `data.patterns[data.pattern]` -- and ran on a Lanes clip,
which has no banks, as `undefined[undefined]`.  Opened on a clip (`!banked`),
an import writes every track into the clip's notes and sizes its content to
them, with no dialog -- which bank to use is a question only a component with
banks has.  The clip's lane length stays, as it does for MIDI loaded into a
clip from the lanes.

**Notes inside the lines** (same day).  `paintNotes` laid its bars out to the
rect's own edges, and a clip's frame IS those edges: the lowest note and the
first and last sat on it, and a run of notes merged into one bar.  They are a
pixel in on every side now, and a pixel in from each end of every note.  One
pitch sits in the middle, as the painter's comment always said.  A note clip
has a `body` now -- a light ground (`NOTE_GROUND`) the notes sit on -- which
every place that draws a clip picks up (see `drawClip`).

**One header, one note blue** (same day).  `LaneView.paintGhost` -- a clip
being dragged, or one on the pointer -- drew its own copy of the header, name
and frame; it calls `curvePaint.paintClip` with `on: true` now and keeps only
its tinted body.  Its content is passed in, so a clip being DRAGGED is the empty
box the comment always meant, not an empty curve drawn from a ghost that is not
there.  Notes on a lane are the piano roll's blue: `NOTECOL` lives in
`ui/voiceColor.js` and the roll, the roll's sounding-key highlight and
`paintNotes` all read it.

### Open, as of 2026-09-23 (end of session)

 - **Load keeps a document's regions** though its help says it forgets them
   (see docs/Sample_Clips.md).  Asked whether to clear them in Load only; no
   answer yet.
 - **The Lanes toolbar Save** (the whole stack) still writes Automation's
   format, which has nothing of a Lanes' data in it -- an empty file.
 - **Note and sequence clips** have no single-clip writer; Save clip refuses
   them with a message rather than writing a curve.
 - **A library drop onto the panel** ignores the pointer: into the selected
   clip, or at bar 1.  Asked which way the snap report came from; no answer.
 - **Fit to length** overwrites what a clip grows onto; asked whether it
   should stop at the next clip instead.
 - A multi-bank `.skwerl-seq` previews and loads its FIRST bank only.
 - `mediaPreview.sampPreview` still renders a document for its facts line;
   its peaks are no longer drawn (the painter draws the picture).


## 2026-09-24 -- a pattern plays its own loop

Joseph: the Piano Roll's `start`/`end` ports go, and a pattern carries its own
loop, as a sample document does.  One shape for a roll's bank and a lane's note
clip: `{notes, play: {from, bars}}` -- `from` in beats, where the notes are, and
the loop's length in bars.  It replaces the roll's `len` (beats), the clip's
`bars`, and the clip's own window (`span`): `NoteClip.contentBars` reads
`play.bars`, so `storesBars(note)` is false and `clampClip` drops a span, as it
does a sample's.  Notes outside the loop stay in the pattern and do not play.

 - `NoteClip.loop(clip, beats)` is the loop in beats; `prepare` lays the notes
   out from its start, so a position is how far into the LOOP it is and the
   voice wrap is the loop's.  The Piano Roll's DSP goes through the same
   `prepare`, laid out again when the signature changes.
 - `upgrade.fixRollLoops`: `len` becomes `play: {from: 0, bars: len / beats}`
   against the project's signature, and the two inputs are dropped.  None of the
   27 projects holding a roll wired them or moved them off 0 and 1.  No saved
   project has a Lanes component, so no note clip is converted.
 - The roll: no bars field, no "Beats" in the inspector.  The loop is drawn by
   `ui/loopPaint.paintLoop`, which WaveView now draws its loop with too, and its
   edges are taken in the ruler only -- on the roll the start would sit over
   every note that begins the loop.  The committed loop is held until the echo
   (`pendLoop`).  Zoom goes out to twice the extent (loop or notes, whichever
   reaches further) plus the wave editor's `PAD` either side.
 - Insert/Delete/Duplicate time move the loop's edges as a note starting there
   would move; Double copies the loop's notes in after it.
 - A painter's `read` is handed the song (`{beats, bpm}`), as `barsOf` is: a
   MIDI file's loop is a whole number of bars.


## 2026-09-24 -- Active, the label column in the canvas, the retrigger

 - **Active** (first item in both menus).  A LANE switched off
   (`lanes[slot].disabled`) plays nothing and every port of it is zero; the
   panel and the face grey it, it takes no gesture and shows no tool cursor,
   and the right button still opens the lane menu to switch it back on.  A CLIP
   switched off (`clip.disabled`) plays as though it were not there -- the lane
   goes past it as past any gap -- and is greyed but still editable.  The voice
   pool of a note lane is left alone, so toggling never rebuilds the graph.
 - **Idle ports are zeroed every block** (`Lanes.quiet`).  A curve or note port
   with nothing playing into it used to hold the last block it wrote -- a lane
   emptied, or switched off, went on putting it out.
 - **The labels and grips are drawn in the canvas** (`LaneView` `gutter` prop,
   `curvePaint.paintLabel`).  As HTML beside the canvas the browser scrolled
   them a frame or more ahead of the lanes.  Not editable inline: **Rename
   lane…** and **Delete lane** are in the lane menu, which the right button
   opens over the label or the grip.  The canvas reports which part is under
   the pointer to the help (`help/panel.helpAt`), since `mouseover` fires once
   on the way into it.  A set name and a borrowed one are drawn alike.
 - **Scroll restore** went onto `$refs.scroll` (the timeline bar) instead of
   the grid, so coming back to the panel drew the canvas scrolled over labels
   at the top.
 - **An edit retriggered every held note.**  `onEdit` rebuilt each note lane's
   voice state fresh, so the note under the play head read as new -- every
   preview frame of a drag, anywhere in the stack.  Measured on bass-grinder:
   1269 onsets against 11.  The state is carried across now (`emit` keys a held
   note by its onset).  Each edit still rebuilds every lane (~0.5ms, a few over
   a block in 2800) -- rebuilding only the lane touched is not done.
 - **Ctrl-drag the grip DUPLICATES** the lane: the stack previews the copy as a
   row (its slot twice in `order`), Esc cancels, the drop adds a lane through
   the grid and writes the original's bag into the new slot.  Its undo is the
   PROJECT's today; Joseph wants it in the Lanes' own -- that is waiting on the
   undo redesign (see the Open list).

### Open, as of 2026-09-24

 - **Undo redesign**, agreed in outline and not started: one history, entries
   tagged by the document they touch, grouped per editor visit (the grid undoes
   a visit in one step, the editor one change at a time); automatic saved
   VERSIONS behind one file with a History menu; undo history not saved into
   the project (it is 95% of bass-grinder).  The duplicate's undo scope waits on
   it.  See memory `skwerl-undo-versions`.
 - Everything in the 2026-09-23 list above that is not struck by this section.


## 2026-09-26 -- a sequence is its own loop

A seq clip holds the same sequence a Beat Seq does, `{steps, div, vels, lens}`,
and `steps × div` IS its loop (see docs/BeatSeq_Clips.md).  The clip repeats it
through its `len`, from the clip's start.

 - **No play region.**  `off`, `span` and `bars` are gone from seq clips.
   `SeqClip.contentBars(clip, beats)` is `loopBeats(seq) / beats`, so
   `storesBars(seq)` is false and `clampClip` drops a span; `phased = false`, so
   `offOf` is 0 and `clampClip` drops an `off` too.  A left trim starts the steps
   again from the first, where the clip now starts.  The step editor has no loop
   fields.
 - **`beats`** is a trailing optional argument on `barsOf`, `spanOf`, `offOf`,
   `phaseOf`, `intoOf`, `regionOf`, `regionTo`, `fitClip`, `stretches` and
   `contentBars`: a sequence is measured in beats, and only the song knows a bar.
 - **`chop`** writes out as many steps of the sequence's own size as the clip
   covers, so what it plays becomes what it is.
 - **Edited on the lane**, as a curve is: drag the step values, right-drag to
   erase, double-click a step to put it back.  The header's **mode badge**
   cycles what the body shows and edits (`ClipPaint.modes` -- Velocity,
   Length), kept on the clip as `clip.mode`, a view setting with no undo step
   (`LanesEditor.onMode`).  Double-click the header to open the full editor.
 - **Upgrade** (`upgrade.fixSeqClips`): a clip saved without a `div` gets the
   division nearest its old step, `bars × barBeats / steps`, and loses
   `off`/`span`/`bars`.  A saved Beat Seq of more than one lane becomes a Lanes,
   one song-long seq clip a lane, one voice wide (`upgrade.fixBeatSeq`).
 - The open item *a multi-bank `.skwerl-seq` loads its FIRST bank only* is how
   it is meant to be: a file is a list of sequences, a Beat Seq takes them all
   as its patterns and a clip takes the first.


## 2026-09-27 -- its own length, a play head, and one rule for every player

A Lanes is as long as the end of its last clip on ANY lane, exact and not
rounded (`clips.lanesEnd`), and plays over that as a Piano Roll plays its
pattern -- one `PlayHead` for the whole stack (`Lanes.where`), read by the
curve, note and sample paths in place of `ctx.beat`.

 - **Inputs** `phase`, `gate`, `play` (`playInput('loop')`), as on the Piano
   Roll.  Ungated, `loop` and `bounce` run off the song's beat 0, so a Lanes as
   long as the song plays as it always did and a shorter one repeats; `trigger`
   and `one-shot` wait for a gate.  A wired phase is the clock.  A note lane
   counts the Lanes' own pass into its cycle, or a clip played once a time
   round would come back at the same cycle.
 - **Where the head is** goes out on `state.curve`, in bars or -1 where nothing
   is playing (`Lanes.update`).  The face's lanes and the editor's lanes, ruler
   and readout draw that, not the transport.
 - **The face** draws every lane over the Lanes' length, lanes touching, with a
   strip along the top of each clip in its lane's color.  Phase and gate are
   ports on the left of the first lane, and `play` a select in a strip along
   the foot (`FOOT`).  The lanes share out the footprint past it
   (`grow.stripSpan`, `fill`), so an even count grows a cell for the strip and
   an odd one fills its empty half row; `growHit` measures by the same share.
 - **The panel** spans twice the length, so there is as much again to zoom out
   over and drag a clip into; a clip dropped out there makes the Lanes longer.
 - **One rule for every player** (Joseph): ungated, loop and bounce follow the
   song, trigger and one-shot wait.  Curve and the Sampler used the voice's own
   gate instead; they no longer do (`test/ungated.js`).  Nothing is upgraded, on
   Joseph's word.  Almost nothing relied on it: the drum voices' envelopes are
   gated through their compound's `note` face port (its `ref`s), so they play
   as before.  What does change: nightbloom-2's thirteen `Song` one-shot
   automation Curves, and sampler-test-2's ungated Sampler.  An ungated
   Sampler loop runs on the transport's frames (`ctx.songTime`).
 - A Lanes saved before it had inputs has no `inputs` key (a save drops an
   empty one), which the engine read unguarded (`AudioComponent`, fixed).
 - An existing Lanes whose last clip ends before the song does now repeats.


## 2026-09-27 -- library drags onto the panel's lanes

Any of the four clip kinds -- curve, sequence, MIDI, sample (a recording is one:
`SampleClip.takes`) -- dragged from the
library onto a lane in the panel lands there as a clip, at the snapped position
it was let go; several land end to end.  `LaneView` takes the drag for the kinds
its host names (`mediaKinds`, from each clip kind's `media`), draws a line where
it would land, and emits `media`; `LanesEditor.onMedia` makes the clips with the
same `mediaData` Open uses, and `placeClips` puts them down -- shared with the
click that places a ghost.  One undo step.  The face's lanes are unchanged.

**...shown as the clips before the drop.**  A drag's uris cannot be read during
dragover, so `mediaDrag.startMediaDrag` keeps them (`draggedURIs`).  The view
emits `dragging` with them on each dragover, and null on leave -- which a drag
cancelled with Esc does too.  `LanesEditor.onDragging` reads each set of files
once (`dropClips`, the same as Open and the drop) into `dragged`, and they are
drawn as the ghost, end to end.  `ghost` is a LIST now, Open's one clip
included, with `span` worked out in `ghostShown`.  The drop places the clips
already read.  The line marker is gone.


## 2026-09-29 -- folding, picking lanes, groups

The grip is gone.  A lane's label has a **[−]/[+] box** that folds it, and the
rest of the label is what picks and drags it.  Lanes can be **grouped**.  The
forks Joseph picked:

 - A **folded lane** is a thin row of its clips' name strips: they pick and move
   by them, their bodies are not drawn or edited.  A **group** has a band of
   its own over its first lane, empty on the timeline; folded, the band is all
   that is drawn.  Folding is a view setting -- saved, no undo step.
 - **No nesting.**  A group is `data.groups[id] = {name, color, disabled,
   folded}` and each lane in it says `lanes[slot].group = id`; `order` stays a
   flat list (`grow.count`, the face, `mediaSave` and the upgrade all read it as
   one), and a group's lanes sit together in it -- every writer keeps them so,
   and `upgrade.fixLaneOrder` pulls scattered ones back together, drops a `group`
   that names nothing, and drops a group with no lanes.
 - **Group off is its own flag**, so each lane keeps its own Active
   (`engine/laneGroups.laneOff`, read by the DSP, the face and the editor).
   The face's label `dim` is a LIST of paths now, and `uiElement.elPath` takes a
   segment that is itself a path (`['groups', ['lanes', s, 'group'],
   'disabled']`).  Otherwise the face ignores groups and folding.
 - **At a group's last lane the pointer's x decides** whether a drop joins it:
   over the indent it does, left of it it does not.  Among a group's lanes a
   drop always joins; over its band's top half it goes above the group -- a
   lane shown first in a group has the band over it, so that is tested before
   the lanes in hand are.  A whole group dragged over another goes to the side
   of that one's MIDDLE its leading edge is on: the edge it is being pulled
   toward, where it would be carried from where it was taken (`leadOf`).
   "Before it", and led by the pointer, it had to be dragged its own height
   and all of the other group before it moved, then jumped (2026-09-29).
 - **A lane command acts on the pick** where the lane asked of is in it --
   Active, Edit (several lanes get a color only: `PromptDialog` with `label: ''`
   has no text field), Delete, Group, Remove from group -- one step each.

**Rows of their own heights.**  `curveLane.Rows` takes `layout` (from
`Rows.layout(sizes)`, each `{h, head}`): a row's own `rowH`, 0 for one not
drawn, and a BAND above it no plot owns.  `at(y)` never answers a row that is
not drawn except by its band; `visible` shows such a row for its band only;
`bandAt(y)`.  Without a layout it is the uniform arithmetic it always was
(test/lanes.js).  The editor's grid spacer is one row of the total height.

**The drag** (`LanesEditor.onLaneDown` .. `dropLanes`) is `laneDrag`: the lanes
in hand, the gap they go into in what is LEFT of the stack, and the group they
land in.  `order` and `rowGroups` show it before the drop, `pendOrder` holds
both until `layoutKey` (the order and every lane's group) moves.  A press that
does not travel 4px is a click.

**Several lanes deleted is ONE strip edit.**  Two `delStrip`s in a row are each
worked out from a config the first has not reached yet -- the second's `order`
would put the first lane back.  So `Grid.delStrip(id, at)` takes a LIST of rows
(Joseph's pick over a contiguous count), accepted only by a class that names
its strips by key and moves its own data: `Lanes.stripData` drops those rows,
`strips.stripWire` takes the keys at them, and `stripData` also deletes a group
the delete leaves empty -- so a single delete, a pick and a group delete all
clean up the same way.

Traps:

 - **LaneView emitted `pick` for a press on the label column** -- which moved
   `sel`, so the host saw a Ctrl-click's lane already selected and the toggle
   took it straight back out.  The label column is the host's to pick from.
 - **`sel` is a ROW.**  The preview moves rows under it, so a mid-drag
   highlight sat on the wrong lane; it follows the pressed lane now.  The pick
   (`lanePick`, by slot) counts only while it holds `sel`'s lane, which is what
   keeps a clip click or an undo from leaving the two disagreeing.
 - **A patch cannot `set` a key under something that is not there.**
   `Patch.parent` walks into `undefined` and throws -- in the worker, where the
   probe saw nothing.  The first group sets `data.groups` whole.

## 2026-09-30 -- the ruler on the lanes' canvas

The timeline across the top was a `TimeRuler` of its own over the `LaneView`:
two canvases, two pixel grids, and the play head across them sat a pixel apart
(and a frame apart while playing) however identically the two drew it.  Now:

 - **`ui/timeline.js`** (`Timeline`) is the ruler -- ticks, labels, loop strip,
   the head's flag, the readout, and every gesture -- in a rect of whatever
   canvas the host has, its gestures out through one `emit(name, value)`.
   `TimeRuler.vue` is a shell over it for the transport bar.
 - **`LaneView` takes `ruler` ({view, loop, snap}) and `readout` ({at,
   label})**: the ruler is its top margin, pinned while the rows scroll under
   it (rows, labels and overlays are clipped below it, `clipRows`), and the head
   and cursor are ONE line each from the loop strip down (`paintTL`).  Its
   gestures come out as `ruler` (name, value); `LanesEditor.onRuler`.
 - The editor's canvas spans the ruler's grid row, sticky at 0, and `width` /
   `left` / `atX` are measured off it less the labels and the pads.

**Sample clips to the sample** (2026-09-30).  The envelope a clip is drawn
from was 512 columns across the whole file, and `docPeaks` took ONE of them per
column of the picture -- a vocal zoomed in was a row of blocks.  Now the audio
sent to the worker is enveloped at a column per 64 frames (`MediaResolve`,
capped at 2^16), `docPeaks` takes the extremes of every file column a column
covers (and an inverted region no longer draws empty), and short of four
FILE columns a pixel (`DocAudio.grain`, and at most 1024 frames -- the picture's
columns spread a file column over several, which drew blocks in between)
`paintWave` reads the samples themselves through
`clipPaint.DocAudio` -- the document laid over the file at the audio's own rate,
as `SampleSource` lays it: extremes of the frames a pixel covers, and past a
frame a pixel a line through them, filled to the middle, with a dot on each
sample 4px apart.  The Lanes zoom stops at 10 ms across (`MIN_SECS`), not a
beat.

**Lanes deleted under a sample's fetch; the selection kept by slot**
(2026-10-01).

- A sample clip's audio was written to the path its clip had when the fetch
  STARTED, a lane slot and a clip index.  Lanes deleted or put back in between
  and it landed on a null lane (`reading 'clips'` in the worker), past the end
  of a list (`setting '_levels'`), or on a clip that was now another.  The bag
  is found again when the audio is ready (`MediaResolve.nestBag`); lanescomp
  checks it.
- `sel` was a ROW, and the lane picks -- slots -- are trusted only while
  `sel`'s lane is among them.  Grouping, leaving a group or an undo moved lanes
  and left `sel` on whatever landed in its row, so the picks fell back to that
  one lane: the menu counted the wrong lanes and Delete took them.  The lane
  selected is now `selSlot`; `sel` is its row, computed.  A drop and a copy set
  the slot, their rows being in an order not yet echoed back; `delLanes` rows
  its lanes in the order the component holds.  Not reproduced: Delete greyed
  out with fewer than every lane picked.

**Clips have ids** (2026-10-01).  A clip was its place in its lane's sorted
list, which moves whenever a clip before it is added, moved or cut -- and the
selection, the picks, pending writes, the gestures inside a clip and the audio
fetched for one all held it by that place.  Now each clip has `id`, a small
number from the Lanes' `clipSeq`, never handed out twice (as a sample's regions
are):

- `engine/clips.withIds(data, [[slot, clips]])` names the clips about to be
  written: one already there keeps its id, as does one moved or edited; a copy,
  a paste, the second half of a split and a clip with none take the next.
  `LanesEditor.editClips` runs every list it writes through it and answers the
  ids it gave, so a caller selects what it made.  `Lanes.stripData` names a
  duplicated lane's clips; `idClips` numbers a whole Lanes (the upgrade, a
  loaded `.skwerl-lanes`); the clipboard copies carry no id.
- The editor: `selId` (computed `selClip`), `pickedIds` (computed `picked`),
  pending writes, and the menu's clip, all by id.  `clipUI` finds a clip's STORED
  index through the clip itself, not its sorted place.  A clip with no id yet
  (an old library entry) is called `@slot:at`, a string no id can equal.
- The stack: `clipSel` by id, no longer dropped when the entries renumber; every
  ItemEdit is handed the clip ID as its entry key (`idOf`/`atId`), so its picks,
  focus and held echo stay on the clip; `echoed` compares by id.
- lanescomp checks the rules; browser: a clip deleted before a picked one leaves
  the stack's selection, the editor's picks and selected clip, and a gesture's
  picks on the same clip; a Ctrl-copy takes the next id.

## 2026-10-01 -- Joseph's test pass: menus, Ctrl-click, paste, arrows

- **Right-click picks first.**  A lane, or a group by its band or strip, that
  is not in the pick is picked before its menu opens (`menuPick`), so what the
  menu acts on is what is lit.  The group menu's Delete is the group's own
  where the pick IS the group, and "Delete N lanes" on the whole pick where it
  is more.  The strip beside a grouped lane is the GROUP's (`gutterAt` says
  'group'), which is why the same selection gave three different menus.
- **Clip and content picked apart.**  Ctrl on a point/note/event toggles it and
  keeps the clip pick (it used to clear it); Ctrl on a clip's empty body
  toggles the clip, settled on release against the pick as it was at the press
  (a band's jitter may already have added it).  Copy/Cut act on picked clips
  only -- the fallback to the clip last touched inside is gone, with `entryOn`.
- **Carried clips.**  Open, Paste (menu and Ctrl-V) and the menu's New all
  `carry` clips on the pointer until a click; `putGhost` is what the click
  commits (`placeOpened`, `putClips`, `onNewClip`).  A pasted clip's `off`
  keeps its row and bars against the first.  Esc lets go.
- **Left/Right** move the picked clips one snap step (`nudgeClips`, through
  `onClipGroup`), held at the start; **Shift** a bar.
- A put-down ghost is held drawn (`pendGhost`, retired by the next `lanes`)
  until the clips echo back: it went on the click and the old clips showed
  for a frame.  A put that commits nothing (no room) answers false and the
  view lets go (`letGo`).  A library DROP still has the gap.
- **Ctrl-click bumped into a copy, then stuck lit.**  `clipTo` counted any
  move as travel, so a 1px bump was a copy drag; the copy landed on its own
  original, changed nothing, no echo came, and `pendCopy` (drawn over the
  whole clips) held until something else redrew.  Now a clip drag ignores
  travel up to `TRAVEL` (3px, as ItemEdit), and `editClips` calls the view's
  `letGo` whenever a commit changes nothing -- which releases `pendGhost`,
  `pendClip` and `pendCopy` alike.
- PopupMenu items take a `key`, drawn dim at the right: "Paste  Ctrl-V".
- **Fit fills the view.**  Measured = drawn all along; the slack was one
  shared WHOLE-pixel lane height, whose next pixel overshot by a pixel a lane
  (16px with a group).  Fit now searches a fractional height (stored to 1/100)
  and `gapFor` is unrounded, so the stack grows smoothly; every row is put on
  the pixel grid where it is drawn (`Rows.onGrid`).  Zoom still steps in whole
  pixels.  Slack under the + row: at most 0.11px in five layouts.
- Browser-checked with real input (CDP): all of the above.

## 2026-10-01 -- clips may overlap

Joseph: a MIDI file opened into a note clip grew it under its neighbours
(Open-into-clip never went through `place`), and moving it then deleted them.
His call: overlaps are allowed, nothing is cut or deleted by a placement, and
the LATER START plays and is what a click takes; of two starting together,
the one placed LAST (his follow-up -- first written as the newer id).
Double-click still only fills the gap (`roomAt`); no flatten command for now.

- `clips.insert` replaces `place` for every editor placement: move, Ctrl-copy,
  paste, Open, a library drop, Fit, the arrows.  A Ctrl-copy that goes nowhere
  is not made (a twin hidden under its original).
- `clips.layered` is what a lane PLAYS: the sorted clips folded through
  `place`, each piece tagged with its clip's index (`LAYER`).  `place` keeps a
  piece's phase, so an earlier clip picks up again past a shorter one on top.
  `audio/Lanes` looks positions up in that and plays the ORIGINAL clip's entry
  (one `prepare` per clip); a piece that ends at a gap is its clip's own end,
  so the gap still holds that clip's end value.  `valueAt` goes through it too.
- Ties: `sortClips` is a STABLE sort on `at` and `insert` appends, so stored
  order is placement order and the last placed is on top.  Checked through
  real editor writes (the clip moved last takes the click, both ways round);
  the curve test's tie has the later-placed clip holding the OLDER id.
- The stack: `clipUnder` takes the LAST clip covering a point (as `entryAt`
  already did); a clip starting short of what is drawn before it repaints the
  row's ground over its rect, header included, so nothing under it shows.  The
  gap lines were already overlap-safe (latest end wins).
- lanescomp: curves against a NAIVE statement of the rule (not the layering),
  over 6.5 bars, edges excused from float drift -- and a mutation that skips
  the layering fails it; note clips (covered note skipped, later ones resume);
  sample clips (the earlier file resumes where it would have been).  The `run`
  helper took a block count: at 256 blocks the old "gaps included" check never
  reached its gap.
- Browser: overlap drawn with the top clip covering; clicks pick the top one.
- A clip being dragged (or let go of and not yet echoed: `heldClips`) is drawn
  last on its row, over everything.
- Stacked headers: under a clip's header the earlier headers' FILLS are laid
  back down (no names), its own goes over them -- a colored one at
  `clipStack` 0.6 so the colors mix -- and `clipWash` once per layer under it
  (`overOf` counts them per stretch).  Mixing alone said nothing: a lane's
  clips share one color.

## 2026-10-01 -- a drag inside a clip crashed (clip ids regression)

`LaneStack.onMove` took the dragging ItemEdit's `drag.i` as an ENTRY index;
since clips have ids it is the clip's ID.  A clip whose id ran past the entry
list sent `laneOf` to no entry, whose undefined id met `x?.i === i` with `x`
null -- true -- and read `.work` / `.k` off null (note and curve drags in
Joseph's 26-entry project).  Now `atId(c.drag.i)`; and `ItemEdit.shown`,
`isPicked`, `selEdge` and `CurveEdit.drawn` no longer match an undefined key
against a missing drag/focus/hot.  Browser: an event dragged in clip 12 of 12
entries, no errors.

## 2026-10-01 -- selected clip border; a note's resize and the lock

- A selected clip's frame is `clipFrameOn`, the selected-note blue (`PICKED`
  in theme.js, shared with `noteOn`).  An unselected clip butted on a selected
  one's end leaves out its left side, which would draw black over the blue.
- `noteEdit.resized` rounded both ends to `host.snap` whatever the lane's lock
  said (moves already went through the map's `snapT`, which honors it).  Now
  through the same `snapT`: the song's grid on a lane, Alt free, none with the
  lock off; in the roll it is the same rounding it was.  Browser: lock off, a
  move and a resize both land off the grid; lock on, both snap.
- The full-size note editor had NO grid lock: the lock after the snap step was
  the SCALE lock ("Snap notes to scale"), which read as one.  Now that button
  is the grid lock (`snapOn` pref, default on; off, `snapTo` is Alt held), and
  the scale lock is a music-note button beside the Scale menus.  SeqEditor
  inherits the grid lock (it has no scale).  Help `tool.snap` in both.

## 2026-10-01 -- a selected clip on top

`LaneStack.onTop` is the one draw order: the lane's (later start over
earlier, last placed over first), then selected clips over unselected, then
what is being dragged over all.  The row painter draws in it and `clipUnder`
takes the last covering clip in it, so a press takes what is seen.  Playback
is unchanged -- the later start still plays where a selected earlier clip is
drawn over it.

## 2026-10-04 -- curve clips: selection, undo, edge dots

- Ctrl-click, a plain band and a click on nothing all did what the grid does
  to the SELECTION already; what looked wrong was the FOCUSED point (the one
  whose handles are drawn) staying lit after it left it.  `CurveEdit.drawn`
  focuses a point only while it is selected.
- Undo did not redraw the curve editor: a lean undo puts back what differed
  INSIDE the same points array, and CurveCanvas watched for a new one.  The
  `points` watch is deep, as LaneStack's and the roll's are.  Delete did
  redraw (key, right button, eraser).
- A band no longer stays after it is let go, in every ItemEdit editor (curve,
  roll, the lanes in place), what it took left selected; a Time range stays,
  its menu acting on it.  `ItemEdit.up`.
- On the lanes a point on 0 was half covered by the clip frame's bottom line,
  drawn after it.  The points are drawn after the frame now, clipped to the
  clip across and to the row down.

Browser: each by real input on bass-grinder's first curve clip; the lanes at
3x.

## 2026-10-04 -- a curve clip in bars, its loop its own

Joseph: no length dialog; zoom out as the roll does; "there shouldn't be any
need to store the length in the curve data".  Stored in BARS (notes stay in
beats: a time-signature change would move them).  First cut computed the loop
from the points where no region was set, so deleting the last point moved it;
his call then: "the loop should then gain a fixed position" -- the NOTE model.

- A curve clip is `{at, len, off?, points, play: {from, bars}}`: points in
  bars from the curve's start, `play` its loop in bars, exactly as a pattern
  holds one (NoteKind).  `contentBars` is `play.bars`, so the points never
  move the loop.  `off` is a trim's phase inside the loop, as on every kind.
  `CurveKind.extent` (furthest point, or the loop's end) is only the editor's
  room; past the last point a curve holds.  `sampleCurve` holds outside its
  first and last point rather than 0 and 1 (the same for every 0..1 shape).
- No clip has a window of its own now: clip `span`, `clips.spanOf`,
  `regionOf`/`regionTo`, `ClipKind.units` and `storesBars`/`storedBars` are
  gone; `clampClip` drops any `span`; `phaseOf` is `mod(off + x - at, bars)`;
  `fitClip` zeroes `off`; the worker entry lost `span` (SeqKind uses `bars`).
  `ClipKind.load(payload, bars)` turns a file into clip fields -- a
  `.skwerl-curve` is still 0..1 plus `bars`, laid over that many, looping all
  of it; a clip saves as one (`CurveKind.file`).
- Views draw and edit 0..1 of the loop (`CurveKind.shape`, via
  `CurveUI.view`); `ClipUI.stored` (`CurveKind.unshape`) turns a committed
  in-place edit, its inverse and previews back into bars in LanesEditor.  An
  untouched point gets back its stored time exactly (71/90*90 was
  71.00000000000001, rewriting every point on every edit).
- CurveEditor edits over a ROOM twice the extent (`openEnd`, `extent` on
  CurveCanvas): Fit fits the curve, the room past it is shaded, the last
  point moves, goes (never below two points), or is passed by a point written
  past it; the loop is dragged in the ruler and stays put otherwise.  The
  length dialog, `resize`, `resizeCurve` and LanesEditor's dead `setBars` are
  deleted.  `2x` copies the curve at its extent and takes the loop with it
  only where the loop was the whole curve; the time menu works in bars.
- Upgrade `curveInBars` (upgrade.js; also on a `.skwerl-lanes` load and a
  clipboard paste), before any `clampClip`, keyed on a curve with no `play`:
  times x `bars`, a last point short of the end held to it; no region or a
  whole-curve one -> loop of the curve, `off` kept as its phase; a region
  inside the curve -> the loop; one that WRAPPED -> the curve laid down twice
  to read on into, so a bend comes over whole (3 such clips in the repo's
  saves).  The in-bars shape of the afternoon in between converts too.

Tests: automation (old shapes upgraded play what they played, 0 error; the
loop; exact round trip), itemedit (open end), lanes/lanescomp/upgrade/curvedoc
on the new shape.  Suite 109/110 -- the 2 lanes.js failures are the
uncommitted `handles` removal in Lane.js.  Browser on bass-grinder: deleting
the last point leaves the loop where it was; extend by a point past the end;
loop past the last point; Fit; undo; 2x; an in-place drag on a 90-bar clip
committed in bars and undone exactly; the lanes drawn as before.

## 2026-10-06 -- Draw did nothing on a new Lanes

No pencil and no clip until a clip existed somewhere: LaneStack asked
`hasClips()` -- whether any entry had a span -- before taking a tool's press,
showing a tool's cursor, Cut's mark, and painting gaps instead of a hold.  A
relic of the curve views the stack once drew; LanesEditor is its only host and
every row is a clip row, so it is gone and those always apply.  Browser: a
fresh empty Lanes, Draw, the pencil shows and a drag makes a clip ('add clip').

## 2026-10-08 -- A lane's voices

Two bugs behind "Lanes cost too much", neither of them the cost:

 - The pool a note lane roots took its width from `lane.voices ?? ctx.nVoices`
   and the DSP from `lane.voices ?? this.nVoices` -- the ctx the Lanes was BUILT
   with, which is the mono pool's, so 1.  Nothing set `lane.voices`, so every
   note lane laid its notes onto one voice of a pool 8 wide: a chord played one
   note.  Now one answer, `Lanes.laneVoices`, read by both: the lane's
   `voices` (default 8, max 16, as a Piano Roll's) where it holds a NOTE clip
   -- `ClipKind.poly`, true for notes only -- and 1 otherwise, since a sequence
   sounds on voice 0 alone.  The Beat Seq upgrade no longer writes `voices: 1`,
   which a note clip added to that lane later would have been held to.
 - An edit that moved a lane's width changed no port, and only a port change
   re-ran the analysis (AudioGraph.onEdit): the first note clip drawn on an
   empty lane had no pool and was silent until a wire or a reload.  onEdit now
   also re-runs it when the class's `polyPorts` answer changes.

Set from **Edit lane…** (one lane): a Voices slider, 1-16.  Tests: voices.js
"a lane's voices"; lanescomp's tests that passed `nVoices` to the constructor
put it on the lane instead.

Then the cost, in the profiler's Lanes row.  Measured in Node (8 lanes, each
into its own small synth), per lane per block of 128: every kind ~9us, the
same for a curve as for a sample, because over half was PLACEMENT asked per
sample -- `phaseOf` -> `barsOf` -> `kindOf` -> `contentBars`, and two float
`%` (a call to fmod each).  Now:

 - `playPort` narrows its region cache to the time round of the clip's
   content the head is in (`clips.repOf`); inside it the phase is
   `(x - rep) / bars`.  `phaseOf` is written on `repOf` too, so there is one
   statement of it.  Against the old one: 26 of 42.9M samples differ, by one
   float32 ulp.
 - A note voice's lookup is cached with the stretch it holds over
   (`noteSched.activeIn`): ~25% off a 512-note pattern, nothing on a short one.
 - A voice in a gap at the start of a block is written for the whole block
   by `NoteKind.begin` (`emitGap`) and skipped by `play` until a note comes.
   Bit-identical over 5000 blocks of chords, glides, chance and clip changes.

    per lane     before   after
    curve          9.0     3.2
    sample        10.0     4.7
    seq            9.8     5.1
    note (8v)     26       14

The voice loop is ONE class now, `noteSched.NoteVoices` (begin + sample), and
the Piano Roll plays through it too: it had none of the above and ran every
SLOT of its pool, twice its polyphony, each sample -- ~52us a block for 8
voices, now ~18.  Bit-identical to the committed roll at 8 and 3 voices,
auditions included.

Then the components that ARE a clip kind play through it.  The Piano Roll
plays through the note port (`NoteKind.lane`/`begin`/`end`): its own voice
claiming and audition are gone, and the long account of the `live` bug moved
to `NoteKind.end`.  Beat Seq runs a one-voice `NoteVoices`, and the rule that
each pass round a sequence's loop is an onset -- written in BeatSeq and in
SeqKind -- is `NoteVoices.repass`, once.  Both bit-identical to HEAD (the
roll at 8 and 3 voices with auditions; Beat Seq in loop, bounce and gated
trigger).  The note port now runs every slot of its pool rather than its
polyphony, as the roll always did: the spares cost a fill a block, and an
audition from a lane's clip editor plays on one of them instead of a voice
the pattern may be using.  Curve and Sampler share what they should already
(`sampleCurve`; SampleWindow + sourceFor + the document) and differ for real.

Left: a note lane still asks each voice every sample.  Handing a kind RUNS of
samples rather than one at a time would take that and the per-sample dispatch
for every kind, and changes the kind API -- not done.

### Open, as of 2026-09-29

 - (2026-10-01) A lane's SLOT is reused by the next lane added after one is
   deleted; anything holding a slot across a delete and an add can reach the
   new lane.  Clips have ids now; lanes do not.
 - (2026-10-01) Joseph saw a lane he had not deleted disappear while deleting
   lanes and putting them back.  Not reproduced: the data round trip is exact
   (104 multi-lane deletes undone) and the worker crashes it came with are
   fixed.  He is retesting.
 - (2026-10-01) Delete greyed out with fewer than every lane picked: reported,
   not reproduced.

 - (2026-10-01) A clip wholly covered by a later one can only be reached by a
   band or by moving what covers it.
 - (2026-10-01) A library DROP still leaves a frame between the ghost going
   and the clips arriving (Paste/Open/New are held, see pendGhost).
 - A multi-clip drag moves clips by a ROW DELTA, which can put some into the
   hidden lanes of a folded group.  Still correct data, not visible there.
 - Ungrouping the last group leaves `groups: {}` until the next load.
