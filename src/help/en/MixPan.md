Audio channels into one, each with its own gain, pan, mute and solo.

They are SUMMED, not averaged: four copies of one signal at **0dB**
leave **12dB** up.

It starts as one channel and a spare input; wiring the spare reveals
the next, up to **32**.  A channel nothing refers to -- no wire, no
value you have set -- is not kept, so unwiring the last one takes it
away again.  A stack of these with meters, names and a master is
Console.

## input.audio

The channel's audio, both channels of it; nothing here sums to mono.
An unwired channel is skipped entirely -- its controls do nothing and
cost nothing.

`audio0` is also the bypass path: disabled, the component passes the
first channel through untouched.

## input.gain

The channel's gain, in dB, and the travel is dB: **-60** at one end of
the knob, **+20** at the other, **0dB** three quarters round.

**-60dB** is silence exactly, and where the port RESTS: a signal wired
here with modulation mode `scale` sweeps `dB = -60 + x*(gain+60)`, so
**0.5** against a gain at **0dB** is **-30dB**, not half.

Move time follows the AMPLITUDE distance, not the dB: **46ms** from
full scale to anywhere, **68ms** up to **+20dB**, a few ms for a 6dB
trim at the quiet end.

## input.pan

A balance, not a pan: the far channel is multiplied by `(1-|pan|)²` and
the near one left alone, so the centre costs nothing and nothing moves
across.

The square is steep -- **30%** already costs the far channel **6.2dB**
-- and since only the far side moves, a hard pan takes **3dB** of total
power out rather than adding it to the near side.

## input.enable

**0** takes the channel out; anything else leaves it in, and `solo`
beats it.

Not a cut: the gain's target goes to silence and the same smoother gets
there -- **46ms** from **0dB**, less the lower the gain is, a cut
outright below about **-40dB**.

## input.solo

Soloing any channel silences every channel that is not soloed, `enable`
or no; and a soloed channel is heard even with its own `enable` at
**0**.

## output.audio

The channels added, each with its own `gain` and `pan` in it.

`gain` reaches **+20dB** and nothing here limits, so this can leave
well above full scale -- the project's output stage catches it, a
**-9dB** trim and a soft clip (Project settings).
