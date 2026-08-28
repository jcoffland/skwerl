Pitch correction: track what the audio is singing, decide where it
should be, and shift it there.

The decision is Note Quantize's -- a scale held as degrees against a
root -- but taken on a *detected* note rather than a wired one, and
carried out on the audio itself.  One voice at a time is what this is
for; see `mode` for what to reach for on a chord.

Set `min` and `max` around the part first: everything else is
downstream of the detector being right.

## input.audio

The audio to tune.

Detection runs once, on the mono sum, and both channels are shifted
by the same ratio: the two sides of a stereo vocal are one
performance, not two, and detecting them apart would let them drift.

## input.target

A frequency to tune to, which replaces the scale entirely: the audio
is pulled to whatever this says, and `scale`, `root`, `lock`
and `flex` take no part in it.  This is how a melody line
hard-tunes a vocal -- wire a Piano Roll's `freq` to it.

Ignored while it reads **0**, so a note source with nothing playing
hands the part back to the scale rather than pulling it to silence.

## input.scale

Which degrees a note may land on, measured from `root` rather than
held as pitch classes -- so moving the root transposes the whole
set, which is what a key change is.

`Chromatic` corrects to the nearest semitone and lets any note
through.  A tighter scale is what stops a flat note landing on a
degree that is not in the key -- and what makes the correction
audible, since a note between two degrees now has further to go.

Editing the keyboard is what makes the set `Custom`: the named
scales answer from their own degrees and would go on ignoring the
keys.

## input.root

The key the scale is measured from.  A port rather than a setting,
so a key change can be wired or automated instead of re-picked.

Every degree moves with it, and a target that is no longer in the
scale is dropped at once -- the note re-snaps on the next block
rather than being held somewhere the key does not go.

## input.amount

How far a note moves towards the scale.

At **100%** it lands on the degree.  At **0** nothing is corrected
and the component is a passthrough.  Between them the note is pulled
part of the way, which is the honest way to tighten a performance
that is nearly right -- it keeps the direction of the singer's own
error instead of erasing it.

## input.retune

How fast the correction moves.  The character knob.

At **0** it snaps hard: every note is exactly on its degree the
moment it is detected, which is the sound everyone knows it for.
Slow leaves vibrato and drift alone and corrects only where the
note is centred -- **50-150ms** is where a correction stops
announcing itself.

With `center` above 0 this settles the note's *centre* only, and
`vibrato` owns the wiggle instead.

## input.mix

Corrected against dry.  Below **100%** the untouched audio is mixed
back in, which softens a correction without slowing it down.

It is also what makes `transpose` a harmony rather than a
transposition: the shifted line sits under the original instead of
replacing it.

## input.lock

How far past the boundary between two degrees the pitch has to go
before the target moves there.

A pitch parked on a boundary is the same distance from the degree
either side of it, so with no lock at all the target alternates and
the tuner warbles on its own -- a warble that is the tuner's and not
the singer's.  **20c** is clear of anything the detector jitters by,
and well inside a legato step, which moves a full scale step and
takes the new degree at once.

A note that has just started has no target to keep: it snaps to
whatever is nearest whatever this says.

A vibrato wider than the gap between two degrees defeats any lock
worth setting.  That one is `center`'s to fix.

## input.hold

How long a nearer degree has to keep winning before the target
moves.

The second half of what `lock` does, and the half that catches a
single bad frame out of the detector rather than a slow drift.  It
delays every real note change by the same amount, so reach for
`lock` first and keep this short.

## input.flex

How much of the gap between two degrees is left uncorrected.

Correction is full near a degree and fades to nothing at the
boundary with the next, so a slide, a scoop or a bend passes through
and only what is trying to *be* a note gets tuned.  It is the knob
that keeps a corrected vocal sounding sung.

The value is the fraction of the gap that fades, not a number of
cents, so a chromatic scale and a pentatonic behave the same way.
At **0** everything is corrected however far off it is.

## input.center

How long the pitch is averaged to find the note's centre.  What is
left over is the vibrato.

Above 0, two things change.  The target degree is chosen from the
average, so a vibrato wider than the gap between two degrees no
longer drags the target back and forth -- which no amount of
`lock` can fix.  And `retune` then governs how fast the *centre*
settles rather than how much wiggle survives, which is what makes
`vibrato` a depth control.

**200-300ms** separates a 5Hz vibrato cleanly.  At **0** there is no
split -- the centre is the pitch itself -- and `retune` does both
jobs.

## input.vibrato

Depth of the vibrato `center` separated out.  **100%** passes it
as sung, **0** holds the note flat, **200%** doubles it.

Needs `center` above 0: with nothing separated there is no vibrato
to scale and this does nothing.

**0** cannot reach dead flat.  The shift applied to a sample is
built from a pitch read about 12ms earlier, so a fast vibrato leaves
a little of itself behind whatever this says.

## input.transpose

Semitones the corrected pitch is moved by, chromatically -- a fixed
interval, so it does not fold back into the scale.

Against a dry mix (`mix` below **100%**) that is a harmonizer
rather than a transposition.  Wired to an LFO it is a vibrato of its
own, which is why it is a signal and not a setting.

Unvoiced audio passes through unshifted, here as everywhere: this
corrects pitch, it does not shift what has none.

## input.ref

The A the whole grid is measured from.

**440Hz** is concert pitch.  Moving it moves every degree with it,
which is what tunes a part to material that was not recorded at
concert pitch -- an old record, an instrument that will not go up.

## input.track

How periodic the audio has to be to count as pitched.

Below it nothing is corrected and the audio passes through
untouched, which is what keeps consonants and breath out of the
tuner.  Raise it for a breathy or noisy source whose notes are
dropping out; lower it if unpitched material is being shifted.

It is a pair of thresholds, not one: strict to become pitched,
lenient to stay.  A single one flaps on busy material, and every
flap swaps the shifted and unshifted streams.

## input.min

Lowest pitch searched for.

Tightening this and `max` around the part is the cheapest way to
rule out octave errors: a detector given the whole range can read a
strong second harmonic as the note, and one wrong octave is a
semitone-perfect correction to the wrong note.  Nothing downstream
can undo it, which is why this is the first knob to set.

Shown as notes rather than Hz because a range is set by ear against
the part: `B1..D5` says more about a vocal than `60..587`.  The
floor is 60Hz -- PSOLA's grain ring holds no longer period.

## input.max

Highest pitch searched for.  See `min`: the pair bound the search,
and a range no wider than the part is what keeps the octave
straight.

## input.mode

Which shifter does the work.

- `psola` -- one voice.  Formants stay put, no shift is exact.
- `stft` -- polyphony and pads, at more latency and some smear.
- `pvdr` -- a phase vocoder: smoother held, more smeared on a hit.

`psola` is the right answer for anything sung: it takes the
detector's own period straight into its grain marks.  The other two
are for what a single period cannot describe.

Unvoiced audio passes through unshifted in every mode.

## output.audio

The corrected audio, with `mix` already applied.

## output.freq

Where the note was put, in Hz -- after the scale, `transpose` and
`ref`.  **0** while nothing is voiced, which is the no-note
convention every note port uses, so it drives an oscillator
directly.

## output.detect

Where the note was *found*, in Hz, before any correction.  **0**
while nothing is voiced.

Against `freq` it is the correction itself, which is what to meter
or record when the question is how far off the part was.

## output.conf

How sure the detector is of that pitch, **0** to **100%**.

Useful as a gate: something keyed off it follows the sung notes and
ignores the breath between them.

## state.trace

Where the note was found and where it was put, one column per
detector frame and about 1.4 seconds across.  Now is the right edge.

The faint line is the detected pitch and the bright one the
corrected pitch, so the distance between them IS the correction --
which is the fastest way to see whether the tuner is doing what you
think.  A break in both is audio nothing was detected in.  One trace
per sounding voice, in that voice's color, the newest on top.

The lit lanes behind them are the scale's degrees: the corrected
line should sit on one.

## state.degrees

Which degrees a note may land on, laid out like a keyboard.  Held
against `root` rather than as pitch classes, so the lit keys
rotate as the root moves.

A key has three states and a click cycles them:

- **lit** -- in the scale, a note may land here
- **dark** -- out of it, a pitch here is pulled to a neighbor
- **amber** -- bypassed: still a target, but left uncorrected

Bypassed is what keeps a blue note in a tuned line: the pitch snaps
*to* that degree and is then let alone, rather than being dragged
off it or pulled somewhere else.

Editing a key is what makes the set `Custom` -- a named scale
answers from its own degrees and would go on ignoring these -- and
one undo covers both halves of that.
