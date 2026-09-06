The two things a snare drum is: a tuned head with a pitch drop on it, and the
wires rattling underneath.  They are separate layers because they decay at
different rates -- the wires ring on well past the head -- and both shapes are
on the face.

The head is two triangle waves a fifth apart, which is close enough to the two
heads of a real drum to read as one.  The wires are band-passed white noise.

`body` and `snappy` are the two decays; `wires` is the balance between them,
and it is the knob that decides whether this is a drum or a hiss.

## state.pitch

The head's pitch drop, over **75ms**.  Full height is about **1.4 octaves**
above `tune`.

Short on purpose: a snare's drop is a tap, not the swoop a kick has.  Longer
and it stops being a snare and starts being a tom.

## state.tone

The head's level, over `body`.

## state.snap

The wires, over `snappy`.  It holds near full for the first fraction before it
falls, which is the wires still being pushed by the head rather than ringing
on their own.

## input.tune

The head's fundamental, **185Hz** by default.  The shell above it follows at a
fifth, so both move together.

## input.body

How long the head rings, in seconds.

## input.snappy

How long the wires ring, in seconds.  Longer than `body` is the usual answer
and what it ships with.

## input.wires

The noise layer's level in dB against the head.  Down is a tom; up is a
rimshot with no drum in it.

## input.gate

A rising edge strikes it.  Both layers are one-shots and run to the end
whatever the gate does after the edge.

## input.vel

How hard, **0** to **1**, sampled and HELD on the gate edge.

LINEAR in level: **0.5** is half, about **-6dB**.  It multiplies after the
trim rather than riding a dB fader, where 0.5 would be 30dB down.

Held because a Beat Seq's velocity lasts only its own step, and reading it
directly would truncate the tail mid-decay.

## input.mute

The choke: above **0** silences it over **3ms**, wherever it had got to.

## output.audio

Stereo -- the noise layer is, the head is not -- trimmed to peak at
**-6dBFS** at velocity 1.
