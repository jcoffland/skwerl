Level, pan and mute on one audio channel: Mix Pan 4's channel strip on
its own, less the solo -- with one channel there is nothing to solo it
against.

This is the VCA.

## input.audio0

The audio, both channels; nothing here sums to mono.  It is also the
bypass path: disabled, the component passes this through untouched.

## input.gain0

The gain, in dB, and the travel is dB: **-60** at one end of the knob,
**+20** at the other, **0dB** three quarters round.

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

**0** takes the channel out; anything else leaves it in.

Not a cut: the gain's target goes to silence and the same smoother gets
there -- **46ms** from **0dB**, less the lower the gain is, a cut
outright below about **-40dB**.

## output.audio

The channel with `gain0` and `pan0` in it.

`gain0` reaches **+20dB** and nothing here limits, so this can leave
well above full scale -- the project's output stage catches it, a
**-9dB** trim and a soft clip (Project settings).
