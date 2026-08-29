The whole oscillator in one component: a frequency in Hz goes in, one of four
analytic waves comes out, and the phase, the gate reset and the tempo sync are
its own.  Nothing else has to be wired.

Everything else here is split in two -- a Phase Gen and a shaper reading its
ramp -- which lets several shapers share one phase.

Wire `freq` first: it has no knob, only a port, so unwired the phase never
moves.

## input.freq

How fast the phase runs, in Hz: one cycle of phase per cycle of the wave, read
per sample.  Wire-only, with no default, so no knob, and unwired reads **0**.

## input.gate

A rising edge restarts the phase at 0, so every note starts at the same point
of the wave; nothing else is read.

There is no crossfade -- the phase jumps, and the step is audible on anything
but a sine.  Unwired it free-runs, as an LFO wants.

## input.pm

Added to the phase just before the wave is read, in cycles.

It does not move the phase the oscillator keeps: letting go leaves the pitch
where it was, which is the difference between this and `fm`.  `smooth` is sized
from `freq` and knows nothing about this, so a deeply modulated `saw` or
`square` aliases.

## input.fm

Added to `freq` per sample, the audio-rate route to the frequency.  Wire-only,
and `fmMode` decides whether it is Hz or octaves.

In Hz, a swing bigger than `freq` runs the phase backwards.

## input.sync

Restarts the phase on the transport's beat, at the phase this holds: **0** is
off, **1** the plain restart to 0.

It lands on the beat and nothing else -- no note division -- so a cycle longer
than a beat never finishes.

## input.stereo

Offsets the two channels' phase in opposite directions, half each way, so the
number is the whole L/R difference in cycles.

**50%** is as wide as it goes, half a cycle with the channels inverted.  Past
that they close again: **100%** is identical channels.

## input.pw

Read by `square` only; on the other three it is inert.  The fraction of the
cycle spent at **-1**: **0.25** holds it low for a quarter of the cycle.

## input.fmMode

What `fm` means.  **0** adds it to `freq` in Hz, a fixed depth being a wider
interval on a low note than a high one; **1** multiplies `freq` by two to its
power, the same interval at every pitch.

It crossfades rather than switches, so **0.5** is the average of the two.

## input.bipolar

Off, the wave is mapped to **0**..**1** instead of **-1**..**1**: halved and
lifted, the same shape either way, the form a modulation target wants.  Applied
last.

## input.smooth

PolyBLEP antialiasing on the discontinuities, read by `saw` and `square`
only -- `sine` has none, and nothing here corrects `triangle`'s corners.

The switch does one other thing on every mode: it turns on the one-sample
crossfade a tempo `sync` lands with.

## input.mode

Which wave the phase is read as.

- `sine` -- nothing for `pw`, and nothing for `smooth` unless `sync` is on
- `triangle` -- **-1** at phase 0, **1** at the half way point
- `saw` -- a rising ramp, with a polyBLEP edge
- `square` -- **-1** below `pw` and **1** above, both edges corrected

## output.audio

The wave, one channel per channel, with `bipolar` applied.

Every mode runs to **-1** and **1** -- except a `saw` with `smooth` on, whose
corrected edge stops one increment short: **0.99** at 220Hz, **0.92** at 2kHz.

## state.signal

One cycle of the wave as the settings make it: computed, not sampled, so it
never shows the pitch, the level or the phase arriving.

It is drawn from the FIRST voice's settings, not the sounding one, so a `pw`
modulated per note shows whichever voice sits in slot 0.
