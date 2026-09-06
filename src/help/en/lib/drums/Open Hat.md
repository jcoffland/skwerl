The Metal source high-passed and left to ring: the same alloy as the Closed
Hat, stopped four hundred milliseconds later instead of fifty.

Wire the Closed Hat's `gate` into this one's `mute`.  A hi-hat is one
instrument with a pedal, so an open hat still sounding when the pedal shuts is
wrong in a way nothing else in a kit is -- and a choke is the only way to say
it.

## state.amp

The level, over `decay`.  It falls fast to about a third and then rings on,
which is the difference between a cymbal that was struck and one that is
merely fading.

## input.tune

The Metal source's first partial, **205Hz**.  Match it to the Closed Hat, or
the pair will not read as one instrument.

## input.decay

How long it rings, in seconds.  **0.42** by default.

## input.tone

The high-pass corner, **6.4kHz** -- a little lower than the Closed Hat's,
which is the body an open hat has and a closed one does not.

## input.noise

The balance between the six squares and the noise wash inside the Metal
source, in dB.

Up is air and a smoother, whiter cymbal; down is bare alloy, which is thinner
and more metallic.  Six squares alone are already 18dB down by 8kHz, so with
this at its floor a high-pass up here has very little left to pass.

## input.gate

A rising edge strikes it.  A one-shot: it rings for the whole of `decay`
whatever the gate does after the edge, which is why the choke exists.

## input.vel

How hard, **0** to **1**, sampled and HELD on the gate edge.

LINEAR in level: **0.5** is half, about **-6dB**.  It multiplies after the
trim rather than riding a dB fader, where 0.5 would be 30dB down.

Held because a Beat Seq's velocity lasts only its own step, and reading it
directly would truncate the tail mid-decay.

## input.mute

The choke: above **0** silences it over **3ms**, wherever it had got to.  The
Closed Hat's `gate` is what belongs here.

## output.audio

Stereo, levelled to **-16 LUFS** at velocity 1 -- as is every entry in
this library, measured by loudness rather than by peak so that a short
bright piece and a long low one sit at the same level to listen to.
