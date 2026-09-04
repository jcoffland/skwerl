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

## input.gate

Resyncs the unison stack on a rising edge -- wire it alongside Phase Gen's.

The lanes carry their own phase accumulators, and the phase signal cannot tell
them a note restarted: a reset from 0.9 to 0.0 looks exactly like a normal 0.1
increment.  Without this a stack survives a new note as a chord.

## input.unison

How many detuned copies, counted in PAIRS around a centre lane -- so **0** is
one lane and **31** is 63.

## input.detune

How far apart the stack is spread, in cents: lanes run from minus to plus this,
so it is the half width, not the total.

## input.spread

How the detunes are laid out, in pairs outward from the centre lane -- so a
lane detuned up is panned with its pair, and pitch and image go the same way.

- `even` -- evenly over the range, one pair per step
- `center` -- squared, so pairs cluster near the middle
- `random` -- a fixed scatter, the same every time, panned independently
- `octave` -- octaves alternating up and down
- `fifth` -- root, fifth, octave, octave and a fifth

## input.width

How far across the image the pairs are spread.  **0** stacks every lane dead
centre, which is a thicker mono rather than a wider stereo.

## input.phspread

How far apart the lanes START in the cycle.

Leave it up.  At **0** every lane begins on the same phase, so the stack is n
coherent copies summed at 1/sqrt(n) and comes out sqrt(n) hot until the detune
pulls it apart -- 18dB on a full stack, on every note, and the one part of a
unison stack nothing downstream can undo.

## input.drift

How far each lane wanders around its own detune, in cents.  Every lane drifts
at its own slow rate, so the stack never settles into one shape -- which is
what a real ensemble does and an exactly-detuned one never does.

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
