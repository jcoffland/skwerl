A pattern of notes on a grid, played against the transport: a gate, a pitch, a
velocity and a pressure, on a voice of its own per note.

It owns its voices rather than borrowing them -- like MIDI In it is a note
source.  It makes no sound: `freq` drives an oscillator, `gate` an envelope.

Decide first whether anything is wired to `gate`.  Ungated, only `loop` and
`bounce` run at all; the other two wait for an edge that never comes.

**MIDI channel**, in the inspector, is which channel to listen to while
recording or stepping notes in.  **Omni** takes any of them.

## input.voices

Notes this pattern can hold at once.  **1** to **16**, default **8**.  The
pool carries twice this many slots, so a note's release rings on while the note
after it starts; the memory the inspector reports downstream is twice this.

Voices are handed out when the pattern is EDITED, not while it plays, and they
rotate: a note takes a voice nothing has used yet before one that is merely
free, so its predecessor's release has the rest of the rotation to ring in.
Once they are all in use it comes back round to whichever has the most room
around it, counting the loop as a circle -- the note that ends at the pattern's
end is next to the one that starts at its beginning.

A note that will not fit is cut short to make room for the one taking its
voice.  Where there is nothing to cut -- a chord bigger than the voice count,
every note starting at the same instant -- the notes that do not fit do not
sound, and the ones that do sound in full.

No port and no face element: it is set on the **Voices** row of the inspector.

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

Pitch up the side, beats across, a block per note; the brighter the note, the
harder it was struck.  On the grid it is a picture and a click opens the
editor, which is where all of the below lives.

- **Press on empty grid and drag right**: a new note.
- **Drag** a note's body to move it, its right edge to resize; **Ctrl-drag** moves a copy, **Shift** during the drag locks it to one axis.
- **Shift-click** adds a note to the selection and **Ctrl-click** takes one out; **Shift-drag** on empty grid marquees, adding to what is already picked.
- **Right-click** a note deletes it, and the rest of the selection if it was in one.
- **Escape** abandons a drag, then clears the selection; **Delete** deletes it, **Ctrl-A** takes all, **Ctrl-C/X/V** copy, cut and paste -- a paste lands where the pointer is.
- **Ctrl-Z** and **Ctrl-Y** step the roll's own undo, as do the two buttons at the start of the second row.
- **Arrows** nudge a semitone or a snap step, an octave or a bar with Shift.
- **Drag the key column** to audition; **double-click** it to select every note of that pitch.
- **Alt-wheel** over a note is its velocity -- the selection's, if it is in one -- with Shift for fine steps.

**Getting around.**  The wheel scrolls the keyboard, with Shift in time, with
Ctrl zooms in time about the pointer and with Ctrl-Shift the row height;
**middle-drag** pans both ways at once.  In the numbered ruler a **drag** zooms
and a **double-click** fits the view to the notes, as the ⤢ button does.  **⤡**
folds the roll down to the pitches that actually have notes.

**Snap** is the toolbar's step, **1/4** down to **1/64** with triplets and
dotted values between; **Alt** turns it off for the gesture.  A resize goes no
shorter than **1/256** of a note -- 1/64 of a beat.

**The commands** in the middle of the toolbar act on the selection, or on the
whole pattern when nothing is selected:

- **Q** Quantize -- note starts onto the snap grid (**Ctrl-Q**)
- **⇥** Legato -- each note runs to the start of the next (**Ctrl-L**)
- **»** Duplicate -- the selection again, directly after itself (**Ctrl-D**)
- **⋈** Join -- notes of one pitch that touch become one (**Ctrl-J**)
- **✂** Chop -- split at every grid line (**Ctrl-E**)
- **↕ ↔** Invert and Reverse -- mirror the pitches, mirror the timing
- **≈** Humanize -- a little off the grid and off the velocity

**Step input** (▶| on the toolbar) writes the pattern a step at a time from the
keyboard instead of against the clock: every note held goes in together, so a
chord is one press of several keys, and the cue moves on when the last of them
is let go.  The arrows move the cue by a step -- right for a rest, left to take
one back.

**Vel, Press, Glide, Chance and Vel range** each open a lane of bars along the
bottom.  A drag sets the whole selection, or the note under the pointer; a
double-click restores the lane's resting value -- **0.8** for velocity, **1**
for chance, **0** for the rest.  Glide is a fraction of the note's length.

**Chance** is how likely a note is to sound, rolled afresh on every pass -- so
a looping pattern varies instead of repeating.  A note that may not play is
drawn with a broken outline.  **Vel range** is how far its velocity may wander
either side of what the Vel lane says, rolled at the same moment.  Both are
per note and neither is stored in what plays, so a render is not the same twice.

**Length** is in bars of the song's own time signature; `×2` doubles it and
copies the pattern into the new half.  A note past the end never sounds, but it
is still drawn.

**Scale.**  The root and scale selects only light the grid, rows off the scale
darker, until the lock beside them is on -- with it on, an edited note lands on
the nearest degree.

**Undo.**  The roll keeps its own, so a hundred note edits step one at a time
in here and count as a single step outside: closing the editor puts one entry
on the project's stack, and undoing that takes the whole session back.  The
history is kept with the pattern, so it survives closing the panel -- and is
thrown away if the notes move while the editor is shut.

Settings are not on it.  The snap, the open lane, the fold, the scale and the
channel change nothing about the pattern, so they persist without ever
appearing in an undo.

**Banks** are patterns held side by side, at the end of the second row; nothing
switches one while the song runs -- it is an edit, and it undoes like one.

**Record** captures live MIDI against the play head, quantized to the snap; the
select beside it filters by channel.

A MIDI file dropped straight on the component replaces the current bank;
through the library browser you get the choice.
