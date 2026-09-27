A row of steps on a clock, each with a velocity and a gate length, played
as a note: when it fires and how hard, never what note -- pitch is a Piano
Roll's job.

A pattern loops over its own steps at its own step size, so a 12-step
pattern of 16ths repeats every three beats.  For several drums on one grid,
use a Lanes with a sequence clip on each lane.

## input.phase

A clock to run on, as a phase ramp: 0 to 1 once per beat.  Wire-only.

With nothing here it follows the song's own beat count, with the groove in it;
a wired clock gets no groove.  Under `loop` and `bounce` a backwards ramp runs
the pattern backwards.

## input.gate

A rising edge plays the pattern from the top.  What happens after the edge is
`play`'s.  Wire-only, and ungated the looping modes free-run instead.

The component is pinned to a single voice, so a polyphonic gate wired in cannot
drag everything downstream into running once per note.

## input.play

What a gate edge starts.

- `trigger` -- once through, whatever the gate does after
- `one-shot` -- once through, or stops on the falling edge
- `loop` -- wraps until the falling edge
- `bounce` -- forward, then backward, until the falling edge

The two that run once need a gate; ungated they sit idle.  `loop` and `bounce`
free-run there instead, from the song's own beat 0, so every pattern lands on
the transport's grid whatever its length.

## output.note

The pattern as a note, on one wire: wire it straight into a drum.

The GATE is **1** while the step sounds and **0** between, and it drops for a
single sample at every onset, so a row of full-length steps retriggers a
downstream envelope instead of reading as one long note.  A step with no
velocity never rises, and neither does one whose Length is **0**.

VELOCITY is the step's, **0** to **1**, held for the whole step.  There is no
pitch: `Note Join` puts one with a pitch from somewhere else.

## state.pattern

The pattern on show, a bar per step, its height the velocity.  On the grid it
is a picture; a click opens the editor, where the steps, the step size, the
length and the banks are set.

**Step**, in the inspector, is the step size of the pattern on show.  Each bank
is a pattern with a step size of its own.

A sequence file dropped on it replaces every bank with the patterns in the
file, the first on show.  Saved, it writes every bank.
