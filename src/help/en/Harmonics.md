An additive oscillator whose waveform is authored rather than chosen: an
amplitude and a phase for each of **32** harmonics, added into one band-limited
cycle.

It is for the harmonic content of a sub bass: a sine's fundamental disappears
on a small speaker, and the odd harmonics over it are what a phone reproduces.
The shipped Sub Bass is built on one.

The signal half of an oscillator: there is no `freq`, so wire a Phase Gen into
`phase`.

Line the phases up: scattered phases peak higher for no extra harmonic content,
and since the cycle is peak-normalized that costs level.

## input.phase

The ramp, 0 to 1 per cycle, one per channel, from a Phase Gen or a Sync Phase.
Its rate is the pitch, and picks the band-limited copy of the cycle.
Wire-only; unwired it reads 0.

At 48kHz all **32** are there below **750Hz**, and the count halves with each
octave up until only the fundamental is left above **12kHz**; because copies
crossfade, each band starts thinning a half octave below.  Level goes with
them: a saw peaked **1.00** at **55Hz**, **0.69** at **4kHz**.

A backwards ramp picks the copy holding the fundamental alone, so reversed this
plays a sine whatever the bins say.

## input.pm

Added to the phase before the read, in cycles.  One value for both channels.

Modulation deep enough to push the phase backwards picks the fundamental-only
copy for those samples, so a heavily modulated note flickers between timbres.

## input.bipolar

Off, the cycle is mapped to **0**..**1** instead of **-1**..**1**: halved and
lifted, the same shape either way, the form a modulation target wants.  Applied
last.

## output.signal

The cycle, one channel per channel of the phase bus, with `bipolar` applied.

Peak-normalized to **1**, one gain across every band-limited copy so they stay
level.  The bins are relative, so adding a harmonic rescales the whole shape
rather than adding to it.  All-zero bins give silence.

## state.harm

The bins in three panes: the wave, then amplitude, then phase, the two bin rows
**32** across.  On the grid it is the cycle with the amplitude row beneath and a
click opens the panel; in a panel it is the editor.

- **Drag** along a row to draw a run of bins; **right-drag** clears them.  **Esc** mid-drag puts them back.
- **Phase** runs **+/-180 degrees** from a centre line; an untouched bin is a tick on it.
- **Odd** harmonics are drawn brighter.
- The buttons write a starting series: `sine`, `sub` (harmonics 1, 3 and 5), `square`, `saw`, `triangle` and `clear`.

A gesture across both rows is one undo step.  The presets start phase-flat
except `triangle`, whose alternating terms are stored as half a cycle of phase.
