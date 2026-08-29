How loud the audio is, as a signal: rectify it and smooth it.

It measures, it does not shape -- the audio passes through untouched.  It is
for driving something else with the level of a part.  To duck one part under
another, wire a Compressor's `side` instead.

`attack` and `release` are the whole component.

## input.audio

The audio to measure, passed through to `audio` unchanged.  Each channel is
followed on its own.

## input.attack

How fast the envelope rises onto a level above where it is.  **0.1ms** to
**500ms**.

A filter corner rather than a ramp time -- the pole sits at one over this, in
Hz -- so at **10ms** the corner is **100Hz** and the envelope is 63% of the way
there in **1.6ms**.

## input.release

How fast the envelope falls once the audio drops below it.  **1ms** to **5s**,
a corner at one over this in Hz, as `attack` is.

There is no hold, so the envelope drops into every gap and this is the only
control over that.  With both corners near the pitch being measured it tracks
individual cycles rather than the level; the release is what decides how far it
falls between peaks.

## output.audio

The input, unchanged.  Here so the follower can sit in the path rather than
beside it.

## output.signal

The envelope, as a positive signal: a magnitude, never negative, and linear
rather than dB -- **0.5** is half of full scale, not -6dB.

Stereo gives one number and not two: the louder channel is what leaves here.
