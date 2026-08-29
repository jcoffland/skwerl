An interval on a frequency: `freq` comes out multiplied by whatever ratio
`cents` names.

Because it multiplies, the same setting is the same musical interval at every
pitch -- the detune, the octave, the fifth on a note port.

It moves a number, not audio.  Nothing here shifts the pitch of a sound; that
is Pitch Shift's job.

## input.freq

The frequency to move, in Hz.

**0** comes out **0**, so an unwired or silent source stays silent rather than
being transposed into something audible.

## input.cents

The interval, in hundredths of a semitone.  **1200** is an octave up, **-1200**
an octave down, and the range is four octaves either way.  Whole cents; there
is nothing finer.

A scalar port: wired, the source is read once a block, so a signal driven in
here steps at block rate rather than moving per sample.  This is not the place
for an audio-rate vibrato.

## output.freq

`freq` times two to the power of `cents` over twelve hundred.  The ratio
changes once a block, but `freq` itself is read per sample, so a source that
glides comes through as it was.
