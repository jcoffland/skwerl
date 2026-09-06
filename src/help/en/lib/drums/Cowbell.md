Two square waves a fifth-and-a-bit apart through a narrow band-pass: the
808's, which is **540Hz** and **800Hz**.

The same alloy the cymbals are made of, heard through a much narrower window.
Two partials instead of six is the whole difference between a cowbell and a
hi-hat -- with six there is no pitch to hear, and with two there is.

## state.amp

The level, over `decay`.  It falls to about **0.6** and then rings on, which
is a struck bell rather than a damped one.

## input.tune

The lower partial, **540Hz** by default.  The upper follows at **40:27**,
which is **800Hz** -- the interval is what makes it a cowbell, so it is fixed
and this moves both.

## input.decay

How long it rings, in seconds.  **0.32** by default.

## input.tone

The band-pass centre, **2.6kHz**.  Well above both partials, so what this
really sets is how much of their square-wave harmonics come through -- up is
brighter and more metallic, down is closer to two sine tones.

## input.res

How narrow that band is.

## input.gate

A rising edge strikes it.  A one-shot -- it runs to the end whatever the gate
does after the edge.

## input.vel

How hard, **0** to **1**, sampled and HELD on the gate edge.

LINEAR in level: **0.5** is half, about **-6dB**.  It multiplies after the
trim rather than riding a dB fader, where 0.5 would be 30dB down.

Held because a Beat Seq's velocity lasts only its own step, and reading it
directly would truncate the tail mid-decay.

## input.mute

The choke: above **0** silences it over **3ms**.

## output.audio

Stereo, levelled to **-16 LUFS** at velocity 1 -- as is every entry in
this library, measured by loudness rather than by peak so that a short
bright piece and a long low one sit at the same level to listen to.
