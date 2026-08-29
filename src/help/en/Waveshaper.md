The other half of an oscillator: it reads a phase ramp and shapes it into
a waveform.  Four analytic waves, a pulse width, and antialiasing on the
two waves that need it.

It generates nothing on its own.  Wire a phase producer: Phase Gen for a
note, Sync Phase for the transport.  The shipped Oscillator and LFO are
those two pairs already made up.

## input.phase

The ramp, 0 to 1 per cycle, one per channel.  Unwired it reads a standing
0 and the output is a constant -- **-1**, or **0** on `sine`.

## input.pm

Added to the phase before the wave is read, in cycles, and it wraps.  One
value serves both channels.

A constant here is where in the cycle a gated note starts -- **0.25** on a
sine is the peak.  A signal here is phase modulation.

## input.pw

Read by `square` only.  The fraction of the cycle spent at **-1**: **0.5**
is the even square, **0.25** a quarter low and three quarters high.

Away from **0.5** the wave carries DC, and nothing here removes it.

## input.bipolar

Off, the wave is mapped to **0**..**1** instead of **-1**..**1**: halved
and lifted, the same shape either way.  That is the form a modulation
target wants.

## input.smooth

PolyBLEP antialiasing on the discontinuities, so `saw` and `square` stay
clean at pitch.  `sine` has none, and `triangle`'s corners break the
slope, not the value.

Off, the wave is the naive one -- the honest choice for an LFO.

## input.mode

Which wave the ramp is read as.

- `sine`
- `triangle` -- **-1** at phase 0, **1** at the half way point
- `saw` -- `2 * phase - 1`, rising
- `square` -- **-1** below `pw` and **1** above

## output.signal

The waveform, one channel per channel of the phase bus.

Every mode runs to **-1** and **1**, **0** and **1** with `bipolar` off --
a little short on a `saw` with `smooth` on, which loses **0.8dB** by
**2kHz**.  Nothing here trims the level.

## state.wave

One cycle of the wave as the settings make it, computed rather than
sampled: it shows the shape and never the pitch, the level or the phase
arriving.

One trace per sounding voice: `pw`, `bipolar` and `smooth` are per voice.
