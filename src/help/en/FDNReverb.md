A feedback delay network: eight delay lines fed back through an
orthonormal matrix, every line reaching every other one on every
pass.

The one to reach for when the tail has to be a stated length: `decay`
is a time in seconds, held within **4%** from **0.5s** to **10s** with
`damp` and `bass` flat.  At their shipped settings the broadband tail
is about a third shorter, which is what they are for.

`size` is geometry, `decay` is ring time, and moving one does not move
the other.

## input.audio

The audio to reverberate.  One network serves both channels, at half
the cost of two independent tanks.

## input.size

Scales all eight line lengths together -- **23.8ms** to **71.7ms** at
**1**, a quarter of that at the bottom and double at the top.

It can be swept while it runs.

## input.decay

T60: how long the tail takes to fall **60dB**.

Defined between the two shelves, **250Hz** to **3kHz**.  `damp` and
`bass` are shares of this time, so away from flat a broadband tail
falls faster or slower -- correct, not error.

## input.damp

The high band's share of `decay`, not a cutoff: at **0.3** everything
above **3kHz** rings a third as long as the middle.  **1** is flat.

The knob labels it in Hz: the default reads `300 mHz`, but read that
as **0.30**.

## input.bass

The low band's multiple of `decay`, the mirror of `damp`, shelf at
**250Hz** -- up to **4x** and down to **0.25x**.

Nothing normalizes the bands against each other: blooming the bottom
leaves the top where it was, to within a couple of percent.

## input.diff

The coefficient of four allpasses in front of the network, **2.3ms**
to **4.8ms**.  Smearing the input gives an attack texture instead of a
click.

At **0** they degenerate to plain delays: the source arrives
undiffused and **13.7ms** late, pushing the tail's first arrival out
to **37.5ms**.

## input.pre

Delay before anything else, up to **0.2s**.  The early reflections
come off the same line, so it moves the whole reverb, not just the
tail.

## input.early

Level of the early-reflection stage: eight taps off the pre-delay line
from **4.3ms** to **69.1ms**, split between the two channels.

They arrive long before the tail does, and that gap is what puts a
source in a room.  `freeze` cuts them along with the input.

## input.mod

Detune depth on the eight lines, up to **24 samples** each, at eight
sub-audio rates between **0.29Hz** and **0.89Hz**.

Forced to **0** while `freeze` is on.

## input.width

**1** keeps the two output taps apart, **0** sums them to the middle.
The early reflections narrow with the tail.

## input.mix

Wet against dry.  Both the early reflections and the tail are on the
wet side of it.

## input.freeze

Holds what is in the network: the input is cut, both shelves go flat,
`mod` stops, and every line's feedback goes to **0.9999**, which no
setting of `decay` reaches.

Releasing it restarts nothing -- what was held goes back to decaying
at whatever `decay` says.

## output.audio

The reverb, `mix` already applied.

Nothing normalizes the wet level against `decay`: a longer setting is
a louder one as well.

A voice that goes idle takes its tail with it, so put this downstream
of wherever the voices are summed if the tail has to outlast the note.
