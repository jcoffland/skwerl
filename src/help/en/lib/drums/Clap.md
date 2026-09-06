A handful of hands: one burst of band-passed noise repeated three times a few
milliseconds apart, then the body of the room behind them.

All four are drawn into the one envelope rather than made with a delay line,
which is the point of the entry -- how many hands there are and how tight they
are is a shape you can drag, and a delay time is not.

## state.amp

The level, over `spread`, and the whole instrument.  Three narrow spikes then
a long tail.

Drag the spikes closer together for one pair of hands, further apart for a
room full of them, and add or remove a point to change how many there are.  A
clap is the only drum here whose identity is in the shape's TIMING rather than
its slope.

## input.tone

The band-pass centre, **1.1kHz**.  Up is a smaller room and thinner hands.

## input.spread

How long the whole shape takes, in seconds -- so it stretches the gaps between
the taps as well as the tail.  **0.42** by default, which puts the three taps
at roughly **0**, **21** and **36ms**.

## input.body

The band-pass resonance.  Up narrows it and the claps ring; down leaves them
as noise.

## input.drive

Into a `tanh` saturator after the envelope.  Up thickens the taps until they
read as more hands rather than as one hand repeated.

## input.gate

A rising edge strikes it.  A one-shot -- the whole shape, taps included, runs
to the end whatever the gate does after the edge.

## input.vel

How hard, **0** to **1**, sampled and HELD on the gate edge.

LINEAR in level: **0.5** is half, about **-6dB**.  It multiplies after the
trim rather than riding a dB fader, where 0.5 would be 30dB down.

Held because a Beat Seq's velocity lasts only its own step, and reading it
directly would truncate the tail mid-decay.

## input.mute

The choke: above **0** silences it over **3ms**, wherever it had got to.

## output.audio

Stereo, levelled to **-16 LUFS** at velocity 1 -- as is every entry in
this library, measured by loudness rather than by peak so that a short
bright piece and a long low one sit at the same level to listen to.
