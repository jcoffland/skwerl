The Metal source, high-passed hard and stopped after fifty milliseconds.

A closed hat IS an open hat stopped early -- that is not a shortcut in the
build, it is what the instrument is.  The only differences between the four
cymbals here are where the high-pass sits and what shape is on top of it.

Wire its `gate` to the Open Hat's `mute` and you have the one thing a hi-hat
pair has to do: the closed one cuts the open one.

## state.amp

The level, over `decay`.  Nearly all of the fall is in the first instant,
which is what a hat closed on the stick does.

## input.tune

The Metal source's first partial, **205Hz**.  Every partial moves with it, so
this shifts the whole alloy rather than tuning a note.

## input.decay

How long, in seconds.  **55ms** by default.  Past **0.2** it stops reading as
closed whatever else you do to it.

## input.tone

The high-pass corner, **7.2kHz** -- the highest in the kit, and most of what
separates this from the Open Hat.

## input.noise

The balance between the six squares and the noise wash inside the Metal
source, in dB.

Up is air and a smoother, whiter cymbal; down is bare alloy, which is thinner
and more metallic.  Six squares alone are already 18dB down by 8kHz, so with
this at its floor a high-pass up here has very little left to pass.

## input.gate

A rising edge strikes it, and resets the source's phase so two hits are alike.
A one-shot -- it runs to the end whatever the gate does after the edge.

Wire this to another cymbal's `mute` to choke it.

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
