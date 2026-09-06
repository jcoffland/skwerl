The stick on the rim and nothing else: two partials a long way from any
harmonic relation, through a narrow band-pass, gone in forty milliseconds.

Short enough that the envelope is most of what you hear.  There is no pitch
curve because there is no time for one -- at this length a sweep is a click
either way.

## state.amp

The level, over `decay`.  Almost all of the fall is in the first instant,
which is what makes it read as wood rather than as a very short tom.

## input.tune

The lower partial, **400Hz** by default.  The upper one follows at **13:8**,
which is close to a minor sixth and deliberately not a harmonic of it.

## input.decay

How long, in seconds.  **45ms** by default; past about **0.15** it stops
being a rim and starts being a woodblock.

## input.tone

The band-pass centre, **1.7kHz**.  This is the knob that decides how much
stick and how little drum.

## input.res

How narrow that band is.  Up rings; down is closer to a click.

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

The choke: above **0** silences it over **3ms**.  Rarely worth wiring on
something this short.

## output.audio

Stereo, levelled to **-16 LUFS** at velocity 1 -- as is every entry in
this library, measured by loudness rather than by peak so that a short
bright piece and a long low one sit at the same level to listen to.
