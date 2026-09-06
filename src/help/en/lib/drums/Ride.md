The Metal source with a band-pass over it: the ping of the stick, on a wash
that lasts a second.

What makes a ride a ride rather than a long hat is that band.  A ride is
struck where the metal does not want to move, so one region of it speaks much
louder than the rest -- `tone` is the wash and the band-pass inside is the
ping, and the two together are why this is a separate entry from the Crash.

## state.amp

The level, over `decay`.  A hard fall to about a quarter in the first tenth,
then a long tail: the stick, then the cymbal.

The knee is the instrument.  Drag it up for more wash, down for a drier ride
that a mix can sit a hat over.

## input.tune

The Metal source's first partial, **205Hz**.

## input.decay

How long the wash lasts, in seconds.  **1.1** by default, and it takes up to
**4** -- a ride left to ring under a chorus.

## input.tone

The high-pass corner, **3.6kHz**.  Lower than the hats, because a ride keeps
the body they throw away.

## input.noise

The balance between the six squares and the noise wash inside the Metal
source, in dB.

Up is air and a smoother, whiter cymbal; down is bare alloy, which is thinner
and more metallic.  Six squares alone are already 18dB down by 8kHz, so with
this at its floor a high-pass up here has very little left to pass.

## input.gate

A rising edge strikes it.  A one-shot: it rings for the whole of `decay`
whatever the gate does after the edge.

## input.vel

How hard, **0** to **1**, sampled and HELD on the gate edge.

LINEAR in level: **0.5** is half, about **-6dB**.  It multiplies after the
trim rather than riding a dB fader, where 0.5 would be 30dB down.

Held because a Beat Seq's velocity lasts only its own step, and reading it
directly would truncate the tail mid-decay.

## input.mute

The choke: above **0** silences it over **3ms**, wherever it had got to.  A
ride is long enough that this is worth wiring where a section has to end
clean.

## output.audio

Stereo, levelled to **-16 LUFS** at velocity 1 -- as is every entry in
this library, measured by loudness rather than by peak so that a short
bright piece and a long low one sit at the same level to listen to.
