Filtered noise with a swell on it: the one thing in this kit that is not
struck.

A shaker is a handful of beads arriving over a few milliseconds rather than
all at once, so its envelope rises before it falls -- and nothing else here
does.  That rise is the whole instrument.  Flatten it and this is a very short
hat.

## state.amp

The level, over `decay`.  It swells to full over the first **8%** of the
shape and decays from there.

Drag that first point later for a softer, sandier shake, earlier for
something closer to a tambourine.  It is the only shape in the library that
starts at zero.

## input.tone

The band-pass centre, **7.4kHz** -- where the beads are.

## input.decay

How long, in seconds.  **130ms** by default: long enough to hear the swell,
short enough to sit between the sixteenths.

## input.cut

The high-pass corner ahead of the band, **5.2kHz**.  Everything below it is
the hand and the shell rather than the beads, so raising this thins it and
lowering it puts a body under it.

## input.res

How narrow the band is.  Up is a smaller, harder bead.

## input.gate

A rising edge strikes it.  A one-shot -- the swell and the decay both run to
the end whatever the gate does after the edge.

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
