# Note Signal

A note source has four things to say and today says them on four wires.  `note`
is one port carrying all four, and a port type rather than an encoding: nothing
is smuggled into a value's range, so nothing can clamp or multiply a note's gate
away (see *Why not an encoding*, below).

## What a note is

`buf[vo]` is an array of `Float32Array`, one per lane -- shaped exactly as
`audio` is, with four lanes instead of two channels:

```js
inputs.note[vo][FREQ][s]        // as inputs.audio[vo][ch][s]
```

`NOTE` in `engine/note.js` already names them and fixes the order; the indices
are exported beside it.

```js
export const NOTE = ['gate', 'freq', 'vel', 'pres']
export const GATE = 0, FREQ = 1, VEL = 2, PRES = 3
```

Not a struct of named arrays, because every other type is `[voices]`-major with
a uniform inner shape, and the two places that read a shape off the BUFFER
rather than off a config -- `VoiceStack.process` and `AutoBuffer.retype` -- stay
one branch each instead of growing a special case.  An array of lanes is what
they already handle; only the lane count moves.

All four are signals.  `vel` would fit in a scalar -- it is a per-note constant
-- but a scalar is one value a block, so two notes landing on one voice inside a
128-sample block would share a velocity slot.  So there is no space saved over
the four ports it replaces: 2 KiB a voice either way.  The win is the wiring.

`gate` stays its own lane rather than being derived from `freq != 0`, because
freq has to outlive the gate.  `PianoRoll` holds the pitch past the note's end
(`hold.freq` is written unconditionally; only `curT` is cleared), `VoicePool`
clears `voice.gate` on note off and never `voice.freq`, and `StringModel` reads
`inputs.freq[vo][s]` every sample of its ring-out.  Zeroing the pitch on release
snaps a ringing string's delay length to `MIN_FREQ`, shuts a key-tracked filter
and detunes a tuned delay.  The 512 B a voice it would have saved is less than
an `auto` port already costs.

## Wiring

Explicit, like everything else.  Four rules:

 - **note -> note** aliases, exactly as audio does when the shapes agree and
   there is no voice map (`BufferEngine._transfer`).
 - **note -> signal / scalar / audio** takes ONE lane, and the DESTINATION names
   it.  The type pair cannot say which: an envelope's `gate` wants gate, a
   phase generator's `freq` wants freq, a level wants vel.

   ```js
   gate: {type: 'signal', note: 'gate'},
   freq: {type: 'signal', note: 'freq'},
   ```

   With nothing declared the lane is **`vel`**.  That is the answer for every
   port that is a control rather than part of a note -- wiring a note into a
   knob modulates it by velocity, which is the only lane that is about the note
   rather than about the pitch.  Anything else, split it.  (Later the
   modulation config can offer the lane as a choice, the way it already offers a
   mode; the default does not change.)
 - **signal / scalar -> note** takes ONE lane, and the SOURCE names it: a port
   tagged `note: 'freq'` lands on the pitch lane, and the other three rest at 0.
   That is what lets an envelope's gate or a knob's pitch drive an instrument
   without a `NoteJoin` in between.
 - **anything that names NO lane -> note** is refused, in silence nowhere: the
   transfer logs it and the port sits at rest.  Guessing would be the implicit
   normalling we took out of `KeyTrack`, and audio is not a lane at all.

## NoteSplit / NoteJoin

`NoteSplit` is one note in, four signals out; `NoteJoin` the reverse.  Between
them they are the only way a lane is reached other than by a port declaring one,
and they are what a patch reaches for when it wants to process a lane -- a
velocity curve, a transposition, a gate held open.

The note processors become note -> note and lose their per-member plumbing:
`NoteGate`'s loop over `NOTE` is already that shape, and `ChordMaker` and
`NoteQuantize` stop declaring four ports to touch one.

## Where the type lives

`portType(cfg)` is switched on at 15 sites in 5 files.  They are not all the
same question, and only some of them want to move onto the type.

**These collapse into a type module** -- one file per type, and adding a type is
writing one:

| what | today | on the type |
|---|---|---|
| allocate | `allocBuf` (`AudioComponent.js`) | `alloc(ctx)` |
| fill from the port's value | `_fill` | `fill(buf, cfg, voices)` -- a note's "value" is four defaults, not one number |
| convert from another type | `_accAudio` / `_accSignal` / `_accScalar` / `_accEnum` | see below |
| debug check | `_isBadBuffer`, `_checkConstant` | `bad(buf, voices, n)` |

**Conversion is the type's, in both directions.**  Destination-major is what the
`_acc*` family already is (`_accAudio` is "fill an audio buffer from anything",
with a `srcType` branch inside), and it is the wrong way round for adding a
type: if `signal` owns how to read a note, adding `note` means editing `signal`,
`audio` and `scalar`.  Source-major has the same fault mirrored.

So: the four primitives are a CLOSED set that already interconvert, and that
table stays where it is.  A composite type owns its own conversions, both ways,
and adding one touches nothing existing.

```js
// engine/portTypes/note.js
export default {
  name: 'note', lanes: NOTE.length, alias: true, scaled: false,
  alloc, fill, copy, bad,
  readChan, readOne,               // out: the lane dstCfg.note names, default vel
  accepts, acc,                    // in: a note, or the lane srcCfg.note names
}
```

`scaled: false` says the port has no curve, range or modulation depth to apply,
which is the third axis past convert-and-allocate.  Nothing has to enforce it:
`connectBase` already refuses a base that is not a signal, and `knobPort` is
already false for a port declaring no `min`/`max`/`default`/`value`.

**These do not move, because they are not about buffer mapping** -- they are
voice-domain semantics, and each already answers correctly for a new type that
is neither `enum` nor `audio`:

 - `voiced` (`VoiceDomains.js:43`) is `!= 'enum'`.  A note is voiced.  Right.
 - `measurePoints` (`VoiceDomains.js:456`) filters to `== 'audio'`.  A note is
   not a measurement point.  Right.
 - `summed` (`BufferEngine.js:29`) is `type == 'audio' && ...`.  A collapse
   picks a note, it does not sum one.  Right.
 - `knobPort` (`portConfig.js:60`), `connectBase` (`AudioComponent.js:569`) --
   both right, as above.

Turning those into flags on the type would be four flags that no type would
ever set differently.  Leave them.

**Two things are real work rather than a refactor:**

 - **`AutoBuffer` has to carry a note.**  It allocates at the widest shape --
   an audio pair -- and re-points the same outer array at the part of it a
   resolved type needs.  A note is wider than audio, and the canonical Voice
   Stack patch is exactly `MIDI In -> Voice Stack -> instrument`, so notes
   through an `auto` port are the main case and not an edge one.  Allocating
   every auto port at four lanes doubles them all; allocating the extra lanes
   LAZILY, on the first retype to `note`, costs nothing for the ports that never
   see one and keeps the outer array's identity, which is the property the plan
   and its consumers depend on.
 - **`VoiceStack.process` reads the shape off the buffer** -- `typeof src[0] ==
   'number'`, `Array.isArray(src[0])` -- and its audio branch copies `_CHS_`
   lanes.  A note is `Array.isArray` too, so it takes that branch and copies two
   lanes of four.  Copying `src[0].length` instead makes it lane-count-agnostic
   and is smaller than what is there now.

## Why not an encoding

The gate was going to ride on `freq` (0 = off) with velocity as a one-sample
negative at each onset.  It does not survive the trip:

 - A raw wire is clamped to the destination port's range before the DSP sees it
   (`BufferEngine._buildScaler`), and `Bowed.freq`, `StringModel.freq` and
   `Sampler.freq` all declare a `min`.  The velocity marker arrives as
   `MIN_FREQ` -- a pitch, silently.
 - The note processors do arithmetic on the lane.  `ChordMaker` multiplies freq
   by a ratio, so the marker comes out `-vel * ratio`.  `NoteQuantize` takes
   `freqToNote`, which is a `log2`, so a negative sample is NaN and a zero is
   `-Infinity`.
 - Velocity would exist for one sample a note instead of continuously, so every
   consumer needs a per-voice latch and anything that starts mid-note -- a wire
   made during playback, a component added live -- never sees it.

A type has none of these, because there is no arithmetic to do on a bundle and
no range to clamp it to.

## One port, not two shapes

A component declares ONE of these, never both:

 - **the bundle**, where it deals in more than one lane -- a note source, a
   note processor, an instrument.  `note: {type: 'note'}` and nothing beside it.
 - **the lane**, where it deals in exactly one.  An envelope has a `gate` and
   nothing else, so it keeps `gate`; growing it a bundle it would ignore is
   three dots of noise.  The port is TAGGED with the lane it is --
   `lanePort('gate')`, or `note: 'gate'` in its own spec -- and that tag is read
   in both directions.

A `note` port takes a whole note, or ONE lane of one.  Which lane a bare signal
IS comes from the source port's tag, the mirror of how a destination names the
lane it wants; a source that names none is refused rather than guessed at.  One
port takes one source, so wiring a single lane in leaves the other three at 0 --
`NoteJoin` is how several are put together.

```js
inputs: {note: {type: 'note'}}                    // an instrument
inputs: {gate: lanePort('gate')}                  // an envelope
outputs: {freq: {type: 'signal', note: 'freq'}}   // a knob that emits a pitch
```

Which lane a leaf is handed therefore falls out of that leaf's own spec, and a
compound needs no new machinery: a face port with no value is a dot, so a wire
into it lands on the leaves' own ports rather than being layered over them (see
docs/Port_Metadata.md), and one face port may ref several inner endpoints.  So a Cello's three dots became one `note` dot ref'ing
`str.note`, `env.gate` and `amp.y`, and each gets the right lane.

**A knob that was also a lane keeps its knob.**  `StringModel.freq`,
`Bowed.freq` and `Sampler.freq` are a string's tuning as much as a note's pitch,
so they stay as `port: false` -- set on the face, never wired -- and the DSP asks
which of the two it was given (`laneOr`).  A note at rest is 0 on every lane,
and 0 is a pitch of nothing rather than "use the setting".

## What the collapse changed

Three things behave differently, all of them inherent to one wire carrying
every lane:

 - **A bundle drives every lane it reaches.**  An oscillator wired from a note
   now gets its gate too, so its phase restarts on each note where before it
   free-ran.  Two golden graphs moved on this (`test/golden.json`, regenerated).
 - **An unwired lane is 0, not the leaf's own default.**  A velocity that used
   to rest at unity because nothing was patched now arrives as 0 and is silence.
   `NoteJoin`'s `vel` therefore rests at FULL.
 - **A computed lane needs a `NoteJoin`.**  A frequency off a Math or a Slew and
   a gate off a Button are two sources and cannot share one port.  The migration
   inserted 250 of them, and a `NoteSplit` wherever a face lane landed on a leaf
   port that says nothing about notes.

`auto` ports only take a bundle where they say `bundle: true` -- the ones that
pass their input along.  A Math computes, so a note wired into one is read as
the lane it names instead of widening its output to four.

## The migration

`tools/MigrateNote.js`, run once over `*.skwerl`, `media/libraries/*` and the
workspace export.  It reads which ports still exist out of the registry rather
than carrying a table, and it is idempotent.  Not an upgrade path: after it the
old shape is simply gone.

What is NOT migrated: the library GENERATORS still emit the four-port shape,
since what they build is a graph in the old vocabulary.  Re-run the tool after
any of them -- `test/drums.js` and friends fail loudly if you forget.

