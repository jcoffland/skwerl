A row of events on a clock, each with a velocity, a length, a pressure, a
chance and a range, played as a note: when it fires and how hard, never what
note -- pitch is a Piano Roll's job.  A piano roll with one row, and edited as
one.

A pattern loops over its own loop, in bars.  For several drums on one grid, use
a Lanes with a sequence clip on each lane.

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

## input.bank

Which bank plays, **0** to **1** split evenly between them: with four, **0** up
to **0.25** is the first and **0.75** up to **1** the last.  Wire-only; unwired,
the bank on show plays.

A switch takes effect at once, and the play head carries on from where it was
rather than starting the new pattern over.  The editor stays on the bank it was
showing and marks the one playing with **▶**.

## output.note

The pattern as a note, on one wire: wire it straight into a drum.

The GATE is **1** while an event sounds and **0** between, and it drops for a
single sample at every onset, so events end to end retrigger a downstream
envelope instead of reading as one long note.  So does every time round the
loop: one event filling the whole loop still retriggers.

VELOCITY is the event's, **0** to **1**, held for the whole event, and PRESSURE
likewise.  An event whose chance roll fails never rises.  There is no pitch:
`Note Join` puts one with a pitch from somewhere else.

## state.pattern

The pattern on show, a bar per event, its height the velocity.  On the grid it
is a picture; a click opens the editor, where the events, the loop and the
banks are set.

A sequence file dropped on it replaces every bank with the patterns in the
file, the first on show.  Saved, it writes every bank.
