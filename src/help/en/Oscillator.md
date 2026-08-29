The plainest oscillator here: a frequency in, one of six waveforms out.
No antialiasing, no FM, no sync, no pulse width, one channel copied to
both.

It predates the split the rest are built on: reach for Phase Gen into a
Waveshaper where a saw or a square has to stay clean at pitch.

## input.freq

In Hz, read per sample.  Wire-only: no default, no knob, and with nothing
there it reads **0** and the phase stands still.

## input.phase

Added to the running phase before the wave is read, in cycles.  Wire-only,
like `freq`.

The sum is not wrapped, so an offset runs `saw`, `esaw` and `psine` off
the top -- `psine` to **7.8** at half a cycle -- `triangle` off the
bottom, and `square` into DC.  Waveshaper's `pm` is the one that wraps.

## input.gate

A rising edge restarts the phase at 0, and that sample is the wave at
phase 0 -- **0** on `sine` and `psine`, **-1** on the other four.

## input.type

- `sine`
- `saw` -- `2 * phase - 1`, rising
- `square` -- **-1** then **1**, half a cycle each
- `triangle` -- **-1** at phase 0, **1** half way
- `esaw` -- a saw bent onto an exponential curve
- `psine` -- a sine drawn as two parabolas

None is band limited, so `saw`, `square` and `esaw` alias at pitch.

`esaw` is not centred: a mean of **-0.44** to remove downstream.

## input.bipolar

Off, the wave is mapped to **0**..**1** instead of **-1**..**1**: halved
and lifted, the same shape either way.

## output.audio

The waveform.  Both channels carry the same samples; nothing here is
stereo.

## state.signal

One cycle of the wave, computed rather than sampled.  Redrawn only when
`type` or `bipolar` changes, so it shows the shape and never the pitch,
the level or what arrives at `phase`.
