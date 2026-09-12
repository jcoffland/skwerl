Scales a signal by how far the played note sits from `root`:
`signal * (freq / root) ^ amount`.

A semitone IS a frequency ratio, so nothing here leaves the frequency
domain.  Reach for it where something should move with pitch: a filter
cutoff, a delay time, an LFO rate.

## input.signal

What gets scaled: a control value, not audio -- often the value a
`freq` port would otherwise take from a knob.

## input.freq

The note to track -- wire it from the part whose pitch should move
this, or from a detected pitch.  **0** -- no note, which is where the
port rests when nothing is wired -- passes `signal` at unity.

## input.root

Where tracking has no effect: at this note the ratio is **1**.  Above
it the signal is multiplied up and below it down -- the other way round
at a negative `amount`.

## input.amount

The tracking exponent, not a blend between tracked and untracked.

- **100%** -- an octave up doubles the signal.
- **50%** -- an octave gives **1.41**, half tracking.
- **0** -- the note is ignored.
- Negative -- the signal falls as the part rises.
- **200%** -- an octave up gives **4**.

## output.signal

`signal` times the ratio, clamped by nothing: at **200%** a note two
octaves above `root` multiplies by **16**.
