A chord out of one note: every voice of the stack it sits in takes its own
semitone offset and its own share of the velocity.

A note processor, not a sound: a `freq` and a `vel` in, the same pair out.  A
Voice Stack makes the copies, and this belongs straight after one.

So the Voice Stack's count is what to set first: with no stack above it there
is one column, applied to everything.

## input.freq

The note to build the chord on, in Hz.  What a column holds is an interval, so
the chord is the same shape at every pitch.

Wire-only: unwired it reads 0, which no ratio turns into a pitch.

## input.vel

The note's velocity, multiplied by the column's own.

A voice past what the grid has stored gets **100%**, so growing the stack adds
voices that change nothing until they are moved.

## output.freq

`freq` times that voice's column, chosen by the voice's position within its own
note's group of copies -- so every held note gets the same chord rather than
one note per column.  Disabled, `freq` passes through.

## output.vel

`vel` times that voice's column.

Nothing balances it: a chord whose columns are all at **100%** is as many
voices as the stack has, all at full velocity.

## state.chords

A column per voice of the stack, showing whichever value the select says.  Both
are always in force, so switching it changes the view and nothing else.  On the
grid it is a picture; in a panel it is the editor.

- **Drag** up and down: set the column pressed on.
- **sweep** on the toolbar: a drag then draws across columns, ramping any skipped.
- **Right-drag**: back to unison, or to full velocity; **double-click** puts one column back on its own.
- **Escape**: abandon the drag.

Pitch grows from a zero line, up for sharp and down for flat, **-36** to
**+36** semitones over the full height, snapped to a whole semitone.  Velocity
runs **0** to **100%**, in thirty-seconds.

A drag stays on the column it started on and lands as one undo step.  Columns
past the stack's count are kept but not drawn, so losing stack voices and
getting them back does not lose what they held.
