Two audio inputs, one control, and a law that decides what the middle
of the travel costs.

`linear` is worth **3dB** in the middle and it is the difference
between a crossfade that dips and one that bulges.  Set it from what is
on the two inputs before touching anything else.

For mixing rather than fading, Mix Pan 4 or Console.

## input.audio0

The **-100%** end.  Also the bypass path: disabled, the component
passes this through and drops `audio1`.

## input.audio1

The **+100%** end.

## input.fade

Where between the two the mix sits: **-100%** is `audio0` alone,
**+100%** is `audio1` alone, **0** the middle -- see `linear` for what
the middle costs.

The far side falls faster than the near side rises: at half travel they
are already **7.7dB** apart.

Smoothed with a 10ms time constant: wired to an oscillator this is a
fader being dragged, not a ring modulator.

## input.linear

Which law the travel follows.  The icon is the law: bowed while it is
off, straight while it is on.

- Off, equal power -- **3dB** down a side in the middle, which holds two UNRELATED signals steady across.
- On, linear -- **6dB** down a side, which holds the SAME signal on both inputs at unity across.

Anything above **0** is fully linear: a switch, not a blend.

## output.audio

The two inputs mixed by `fade` under `linear`'s law.  Nothing is
trimmed inside, so at **±100%** what leaves is exactly the input at
that end.
