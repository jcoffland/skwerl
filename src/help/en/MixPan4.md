Four audio channels into one, each with its own gain, pan, mute and
solo.

They are SUMMED, not averaged: four copies of one signal at **0dB**
leave **12dB** up.  One channel of this is Gain Pan, less the solo; a
stack of them with meters, names and a master is Console.

## input.audio0

Channel 0's audio, both channels of it.  An unwired channel is skipped
entirely -- its controls do nothing and cost nothing.

## input.gain0

Channel 0's gain, in dB, and the travel is dB: **-60** at one end of
the knob, **+20** at the other, **0dB** three quarters round.

**-60dB** is silence exactly, and where the port RESTS: a signal wired
here with modulation mode `scale` sweeps `dB = -60 + x*(gain+60)`, so
**0.5** against a gain at **0dB** is **-30dB**, not half.

Move time follows the AMPLITUDE distance, not the dB: **46ms** from
full scale to anywhere, **68ms** up to **+20dB**, a few ms for a 6dB
trim at the quiet end.

## input.pan0

A balance, not a pan: the far channel is multiplied by `(1-|pan|)²` and
the near one left alone, so the centre costs nothing and nothing moves
across.

The square is steep -- **30%** already costs the far channel **6.2dB**
-- and since only the far side moves, a hard pan takes **3dB** of total
power out rather than adding it to the near side.

## input.enable0

**0** takes channel 0 out; anything else leaves it in, and `solo0`
beats it.

Not a cut: the gain's target goes to silence and the same smoother gets
there -- **46ms** from **0dB**, less the lower the gain is, a cut
outright below about **-40dB**.

## input.solo0

Soloing any channel silences every channel that is not soloed, `enable`
or no; and a soloed channel is heard even with its own `enable` at
**0**.

## input.audio1

See `audio0`.

## input.gain1

See `gain0`.

## input.pan1

See `pan0`.

## input.enable1

See `enable0`.

## input.solo1

See `solo0`.

## input.audio2

See `audio0`.

## input.gain2

See `gain0`.

## input.pan2

See `pan0`.

## input.enable2

See `enable0`.

## input.solo2

See `solo0`.

## input.audio3

See `audio0`.

## input.gain3

See `gain0`.

## input.pan3

See `pan0`.

## input.enable3

See `enable0`.

## input.solo3

See `solo0`.

## output.audio

The four channels added, each with its own `gain` and `pan` in it.

Nothing here limits, so this can leave well above full scale -- the
project's output stage catches it, a **-9dB** trim and a soft clip
(Project settings).
