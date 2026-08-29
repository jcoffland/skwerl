A pattern of notes on a grid, played against the transport: a gate, a pitch, a
velocity and a pressure, one voice per overlapping note.

It owns its voices rather than borrowing them -- like MIDI In it is a note
source.  It makes no sound: `freq` drives an oscillator, `gate` an envelope.

Decide first whether anything is wired to `gate`.  Ungated, only `loop` and
`bounce` run at all; the other two wait for an edge that never comes.

## input.voices

Twice this many notes at once: the pool carries a release slot per voice and
the roll fills those too.

Voices are handed out when the pattern is EDITED, not while it plays: an
over-full bar cuts short the note ending soonest rather than dropping the one
that would not fit.

Structural: changing it rebuilds everything downstream.

## input.phase

A clock to run on, as a phase ramp: 0 to 1 once per beat.  Wire-only.

With nothing here it follows the song's own beat count, with the groove in it;
a wired clock gets no groove.  Under `loop` and `bounce` a backwards ramp runs
the pattern backwards.

## input.gate

A rising edge plays the pattern from the top.  What happens after the edge is
`play`'s.  Wire-only, and ungated the looping modes free-run instead.

One gate for the whole pattern, not one per note.

## input.play

What a gate edge starts.

- `trigger` -- once through, whatever the gate does after
- `one-shot` -- once through, or stops on the falling edge
- `loop` -- wraps until the falling edge
- `bounce` -- forward, then backward, until the falling edge

The two that run once need a gate; ungated they sit idle.  `loop` and `bounce`
free-run there instead, from the song's own beat 0, so every pattern lands on
the transport's grid whatever its length.

## input.start

Where the played range begins, as a fraction of the pattern's length.  Notes
outside the range never sound, though they are still drawn.

Moving it keeps the head's place WITHIN the range, so the pattern under it
slides by however far the marker went.

Ungated, the RANGE is what locks to beat 0: half a pattern repeats twice as
often.

## input.end

Where the played range ends, as a fraction of the pattern's length; **1** is
its own end.  Moving it keeps the head where it is, so dragging that marker
plays on to its new end rather than jumping.

Below `start` nothing is left to play: the head stops there, with a note under
it held, gate up.

## output.gate

**1** while that voice is holding a note, **0** between them.

It drops for the single sample a note starts on, so two notes back to back
retrigger a downstream envelope.

A note still sounding when the range wraps is the same note across the seam, so
the gate does not drop there.

## output.freq

The note's pitch in Hz, A4 = **440Hz**.

It HOLDS between notes rather than falling to zero; what says whether anything
is sounding is `gate`.

Glide runs the pitch from whatever this voice last held, over the fraction of
the note's own length the Glide lane says -- the previous note IN THAT VOICE,
not necessarily the one before it on the grid.

## output.vel

How hard the note was struck, **0** to **1**; a note drawn in the editor gets
**0.8**.  Held for the note's whole length and past the end of it, as `freq`
is.

## output.pres

The note's pressure, **0** to **1**, **0** unless the Press lane has been drawn
on.  A per-note constant, not a curve, held past the end as `freq` is.

## state.pattern

Pitch up the side, beats across, a block per note.  In a small box it is a
picture and a click opens the panel; past **560** by **150** pixels it is the
editor.

- **Press on empty grid and drag right**: a new note.
- **Drag** a note's body to move it, its right edge to resize; **Ctrl-drag** moves a copy.
- **Shift-click** adds a note to the selection; **Shift-** or **Ctrl-drag** on empty grid is a marquee.
- **Right-click** a note deletes it, and the rest of the selection if it was in one.
- **Escape** abandons a drag; **Delete** clears the selection, **Ctrl-A** takes all, **Ctrl-C/X/V** copy, cut and paste.
- **Arrows** nudge a semitone or a snap step, an octave or four beats with Shift.
- **Wheel** scrolls the keyboard, with Shift in time, with Ctrl zooms.
- **Drag the key column** to audition.

**Snap** is the toolbar's step, **1/4** to **1/64**, **1/16** to start with;
**Alt** turns it off for the gesture.  A resize goes no shorter than **1/256**
of a note -- 1/64 of a beat.

**Vel, Press and Glide** each open a lane of bars along the bottom.  A drag
sets the whole selection, or the note under the pointer; a double-click
restores **0.8** for velocity, **0** for the others.  Glide is a fraction of
the note's length.

**Length** is in bars, four beats each; `×2` doubles it and copies the pattern
into the new half.  A note past the end never sounds, but it is still drawn.

**Scale.**  The root and scale selects only light the grid, rows off the scale
darker, until the lock beside them is on -- with it on, an edited note lands on
the nearest degree.

**Banks** are patterns held side by side; nothing switches one while the song
runs -- it is an edit, and it undoes like one.

**Record** captures live MIDI against the play head, quantized to the snap; the
select beside it filters by channel.

A MIDI file dropped straight on the component replaces the current bank;
through the library browser you get the choice.
