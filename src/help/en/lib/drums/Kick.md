Three layers under one shape: a sine swept down two octaves for the body, a
short saturated sine just above it for the punch, and a high-passed noise
burst for the click.

One oscillator cannot be a kick.  The sweep spends milliseconds in the upper
half of its range against a fifth of a second on the fundamental, so what is
loud and what is long are not the same sound -- and nothing below 400 Hz can
make the tick a small speaker needs to find it.

Start with `tune` and `decay`; `click` and `punch` are how much of the other
two layers you want under them.  The two curves are the instrument, and both
are editable: `pitch` decides what note it reads as, `amp` decides whether it
punches or thuds.

## state.pitch

Where the note goes, over the first **130ms**.  The full height of the shape
is about **two octaves** above `tune`, so at the default it starts near
**230Hz** and settles on **55**.

Its own time base, not the amp's: how fast the pitch falls and how long the
level lasts are separate decisions, and a kick that drops slowly over a short
body is a completely different drum from one that snaps down over a long one.

## state.amp

The level, over `decay`.  A fish-tail rather than a fall: full, then a dip
around **25ms**, then the body swelling back.

The dip is not decoration.  The sweep is at a different frequency every
millisecond, so a plain decay is loudest while the pitch is passing 150-300 Hz
-- exactly the region that makes a kick sound boxy.  Ducking it there starves
that band and lets the fundamental have the tail.

## input.tune

The fundamental the sweep lands on, **55Hz** by default.  The whole sweep
moves with it, so this tunes the drum rather than shifting only its bottom.

## input.decay

How long `amp` takes, in seconds.  Absolute time, not a note division: at
**0.45** it is a 450 ms kick at any tempo.

## input.click

The noise layer, in dB.  A **15ms** burst high-passed at **840Hz** -- the only
part of a kick above 400 Hz, and what makes it audible on a laptop.

## input.punch

The second sine, in dB.  A **55ms** decay through a tube saturator, tuned just
above the body so the two thicken rather than beat against each other.

## input.gate

A rising edge strikes it.  Everything inside is a one-shot, so the hit runs to
the end whatever the gate does after the edge -- a drum is not held.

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
