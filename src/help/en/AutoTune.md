Pitch correction: track what the audio is singing, snap it to a scale -- Note
Quantize's, on a *detected* note -- and shift it there.

Set `min` and `max` around the part first: everything else is downstream of the
detector being right.

## input.audio

The audio to tune.  Detection runs once on the mono sum and both channels shift
by the same ratio, so a stereo pair cannot drift apart.

## input.target

A frequency to tune to.  It replaces the scale entirely: `scale`, `root`,
`amount`, `lock` and `flex` take no part in it.  Ignored while it reads **0**,
which hands the part back to the scale.

## input.scale

Which degrees a note may land on, measured from `root`.  `Chromatic` corrects
to the nearest semitone and lets any note through.

## input.root

The key the scale is measured from -- a port, so a key change can be wired.
Moving it drops the current target and the note re-snaps.

## input.amount

How far a note moves towards the scale: at **100%** onto the degree, part way
keeps the singer's own direction of error.

**0** is not a bypass.  It switches off the scale correction only: `transpose`
and `vibrato` still shift, and the audio still comes out delayed by `mode`'s
latency.

## input.retune

How fast the correction moves.

At **0** it snaps hard, every note on its degree the moment it is detected --
the sound everyone knows it for.  Slow leaves vibrato and drift alone and
corrects only where the note is centred.

## input.mix

Corrected against dry.  The dry is not delay matched -- it is the input as it
arrives, against a shifter output `mode`'s latency behind it -- so the two comb
rather than blend.

## input.lock

How far past the boundary between two degrees the pitch has to go before the
target moves.  Without it a pitch parked on the boundary alternates and the
tuner warbles.

## input.hold

How long a nearer degree has to keep winning before the target moves.  The
second half of what `lock` does, and it delays every real note change, so keep
it short.

## input.flex

How much of the way from a degree out to the boundary is left uncorrected: at
**25%** the outer quarter fades, so a slide or a bend passes through untuned.
At **0** everything is corrected.

## input.center

How long the pitch is averaged to find the note's centre; what is left over is
the vibrato, and **200-300ms** separates a 5Hz one.  Above 0 a vibrato wider
than the gap between two degrees stops dragging the target about.

## input.vibrato

Depth of the vibrato `center` separated out: **100%** as sung, **0** flat,
**200%** doubled.  Needs `center` above 0, and cannot reach dead flat: the
shift comes from a pitch read 10ms earlier in `psola`, further back in the
other two.

## input.transpose

Semitones the corrected pitch is moved by, chromatically, so it does not fold
back into the scale.  A signal: an LFO here is a vibrato.

## input.formant

The spectral envelope, moved independently of the pitch: the size of the
singer rather than the note being sung.  `psola` only -- the two STFT modes
carry the envelope along with the pitch and have nothing here to scale.

At **0** the formants stay exactly where they were, which is why a corrected
voice is still that voice.  It earns its keep against a large `transpose`,
where correction alone starts to sound like a smaller or larger person: a few
semitones the other way puts the body back.

## input.ref

The A the whole grid is measured from.  **440Hz** is concert pitch; moving it
moves every degree with it.

## input.track

How far from periodic the audio may be and still count as pitched -- **100%**
minus the confidence a note needs.  Above it nothing is corrected and the audio
passes through untouched.  Raise it for a breathy source whose notes drop out.

## input.min

Lowest pitch searched for.

Tightening this and `max` around the part rules out octave errors: a detector
given the whole range can read a strong harmonic as the note, and nothing
downstream can undo it.

## input.max

Highest pitch searched for.  With `min` it bounds the search.

## input.mode

Which shifter does the work.

- `psola` -- one voice.  Formants stay put, 33ms of latency.
- `stft` -- polyphony and pads, at 224ms and some smear.
- `pvdr` -- a phase vocoder, needing no spectral peak to lock to.

`psola` for anything sung; of the other two `stft` is the cleaner on held
material.

## output.audio

The corrected audio, with `mix` already applied.

## output.freq

Where the note was put, in Hz, after the scale, `transpose` and `ref`.  **0**
while nothing is voiced.

## output.detect

Where the note was *found*, in Hz, before correction.  Against `freq` it is the
correction itself.

## output.conf

How sure the detector is of that pitch, **0** to **1**, the other side of
`track`.

## state.trace

Where the note was found and where it was put, the last 1.4 seconds of it.

The faint line is the detected pitch and the bright one the corrected, so the
distance between them IS the correction.  A break in both is audio nothing was
detected in.

## state.degrees

The scale as a keyboard, the lit keys rotating with `root`.  A click cycles
three states:

- **lit** -- in the scale, a note may land here
- **dark** -- out of it, a pitch here is pulled to a neighbor
- **amber** -- bypassed: a target still, but left uncorrected

Bypassed is what keeps a blue note in a tuned line.
