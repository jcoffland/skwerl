The Metal source opened up and left to ring for two seconds: the loudest and
longest thing in the kit, and the one that is all wash and no ping.

It is the Ride with the high-pass two octaves lower and the shape held up
instead of dropped.  That is the difference between a cymbal you keep time on
and one you hit once at the top of a section.

## state.amp

The level, over `decay`.  It falls only to about **0.6** in the first tenth
and then decays slowly -- a crash blooms rather than pings, and holding that
first knee high is what does it.

## input.tune

The Metal source's first partial, **205Hz**.  Down is a bigger, darker
cymbal; up is a splash.

## input.decay

How long it rings, in seconds.  **2.2** by default, up to **4**.

Long enough to still be sounding on the next bar, which is the point.  If the
tail is in the way, choke it rather than shortening it -- a short crash is a
splash.

## input.tone

The high-pass corner, **2.8kHz** -- the lowest of the four cymbals, so this
keeps body the others throw away.

## input.noise

The balance between the six squares and the noise wash inside the Metal
source, in dB.

Up is air and a smoother, whiter cymbal; down is bare alloy, which is thinner
and more metallic.  Six squares alone are already 18dB down by 8kHz, so with
this at its floor a high-pass up here has very little left to pass.

## input.gate

A rising edge strikes it.  A one-shot: it runs the whole of `decay` whatever
the gate does after the edge.

## input.vel

How hard, **0** to **1**, sampled and HELD on the gate edge.

LINEAR in level: **0.5** is half, about **-6dB**.  It multiplies after the
trim rather than riding a dB fader, where 0.5 would be 30dB down.

Held because a Beat Seq's velocity lasts only its own step, and reading it
directly would truncate the tail mid-decay.

## input.mute

The choke: above **0** silences it over **3ms**, wherever it had got to.  The
one place a choke on a crash is normal is a stop -- the downbeat everything
cuts on.

## output.audio

Stereo, levelled to **-16 LUFS** at velocity 1 -- as is every entry in
this library, measured by loudness rather than by peak so that a short
bright piece and a long low one sit at the same level to listen to.
