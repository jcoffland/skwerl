A mixing console: a channel strip per source -- fader, meter, pan,
mute, solo and a name -- and a master the whole sum leaves through.

It starts as one channel.  Wire it and a spare port appears below;
wiring the spare reveals the next, up to **32**.

Set the faders from levels measured part by part, not by ear: one
finished track's thirteen parts spanned **38dB** at unity.

## input.audio

A channel's audio.  The bottom port is the spare; wiring it reveals the
next channel.

An unwired channel in the MIDDLE is drawn dimmed and skipped
entirely -- a hole is an ordinary thing to be in.  Unwiring the last
one gives it back, and its fader, pan, buttons and name with it: a
channel exists while it is wired, and nothing else holds it.

Deleting one from the middle is the component's own menu, over the
channel it names, and every higher-numbered channel moves down a
place, wires and all.

## input.gain

A fader, in dB, and the travel is dB -- **-60** at the bottom, **+20**
at the top, **0dB** three quarters up.  The master's is the same.

**-60dB** is silence exactly, and where the port RESTS: a signal wired
here with modulation mode `scale` sweeps `dB = -60 + x*(fader+60)`, so
**0.5** against **0dB** is **-30dB**, not half.

Move time follows the AMPLITUDE distance, not the dB: **46ms** from
full scale to anywhere, **68ms** up to **+20dB**, a few ms for a 6dB
trim near the bottom.

## input.pan

A balance, not a pan: the far channel is multiplied by `(1-|pan|)²` and
the near one left alone, so the centre costs nothing and nothing moves
across.

The square is steep: **30%** already costs the far channel **6.2dB**.
Only the far side moves, so a hard pan takes **3dB** of total power out
rather than adding it to the near side.  The master has no pan.

## input.enable

**0** takes the channel out; anything else leaves it in, and `solo`
beats it.

Not a cut: the gain's target goes to silence and the fader's own
smoother gets there -- **46ms** from **0dB**, less the lower the fader,
a cut outright below about **-40dB**.

## input.solo

Soloing any channel silences every channel that is not soloed, `enable`
or no -- and a soloed channel is heard even with its `enable` at **0**.

## output.audio

Every channel added and trimmed by the master, a fader like any other
reaching **+20dB**.

Nothing is divided by the channel count and nothing here limits -- the
project's output stage catches that, a **-9dB** trim and a soft clip
(Project settings).

## state.level

RMS, one bar per output channel, rising at once and falling with a
**250ms** release, then no faster than **0.75** of full scale a second
-- see Meter.

A channel's meter reads what that channel SENDS INTO the sum -- post
fader, post pan, post mute -- not what arrived at its input.  The
master is not in it.  Polyphonically it reads low, the same way a Meter
does.

## state.label

A name for the channel, typed in the panel -- the face only shows it.
Empty, it shows what feeds the channel, or its number.
