A chord out of one note: every voice of the stack it sits in takes its own
semitone offset and its own share of the velocity.

A note processor, not a sound: a `freq` and a `vel` in, the same pair out.  A
Voice Stack makes the copies, and this belongs straight after one.

So the Voice Stack's count is what to set first: with no stack above it there
is one column, applied to everything.

## input.note

The note to build the chord from.  Its pitch and velocity are what
this rewrites per stack voice; gate and pressure pass through.

## output.note

One note per stack voice, at its own interval and level.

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
