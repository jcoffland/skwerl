A pattern of notes, over the bars it plays across.  Everything on the top bar
is about the pattern as a whole; the second bar is what is done to the notes in
it.

Every command acts on **the selection, else the whole pattern**, so nothing has
to be picked first.

## part.roll

The notes.  What the left button does here is the **tool**, at the head of the
bar above.

- **Drag** a note to move it, an end to resize.
- **Click** a note to select it, **Ctrl-click** to add or remove one.
- **Shift-drag** empty space to select a region, whatever the tool.
- **Drag the edges** of that region to adjust it; the notes follow as it moves.
- **Right-click** a note to delete it, and the selection with it.
- **Ctrl-drag** copies what is dragged.
- **Shift-drag** locks to one axis, **Alt** ignores the snap.
- **Alt-wheel** sets velocity.
- **Arrow keys** nudge the selection; with **Shift**, by an octave or a bar.
- **Drag** in the ruler to zoom, double-click it to fit.
- **Double-click** a key at the left to select every note of that pitch.

The wheel follows the column it is over: on the roll it scrolls time and
**Ctrl-wheel** zooms time; over the keys it scrolls pitch and **Ctrl-wheel**
zooms the rows.  **Shift** takes the other axis either way.

## part.tool

What the left button does on the roll.  The digits **1**–**5** pick one, and
nothing else changes with it: the middle button still pans, the right button
still deletes, **Shift-drag** still selects.

- **Pointer** selects, and a **double-click** writes a note one step long.
- **Select** drags a span of time across every pitch, and selects what is in it.
- **Draw** writes a note per click; dragging either way sizes it.
- **Erase** deletes what it touches, and a drag sweeps through a chord.
- **Cut** splits a note at the nearest snap line, or at the pointer with **Alt**.

An Erase or Cut sweep is one undo step, however many notes it went through.

A Select span stays where the drag left it, and what it covers is what is
selected — so its edges can be taken hold of and moved, and notes join and
leave the selection as they do.  **Escape**, or a click on the roll, drops it.
The time buttons on the bar below act on it (see each one's help).

The tool is Pointer every time the editor opens.

## tool.clear

Deletes the selection, else empties the bank.  One undo step.

## tool.record

Writes what is played in live, while the transport runs.

## tool.step

Writes what is played in one step at a time, without the transport running.
The **right arrow** leaves a rest, the **left arrow** takes the last step back.

## tool.double

The selected time again, straight after it, over whatever notes are there --
nothing is pushed along, and the selection moves on to the copy, so pressing it
again fills the next span.  The selected time is the **Select** span, else from
the first selected note to the end of the last, rounded up to the grid.
With nothing selected, the loop is doubled and its notes copied in after it.
**Ctrl-D**.

## tool.loopToSel

Sets the loop to the selected time: the span the **Select** tool marked out,
else from the first selected note to the end of the last.  **Ctrl-L**.

## tool.deleteTime

Takes the selected time out and closes the gap: everything after it moves back
by as much, the loop's edges with it.

## tool.insertTime

Opens as much time as is selected, at its start: everything after it moves on.


## part.scale

The root and the scale, which decide which rows are drawn as in-key.  On their
own they only mark the roll; `lock` is what makes them bind.

## tool.lock

Notes snap to the scale as they are written and moved.  Off, the scale is a
guide and nothing more.

## part.expr

Which per-note value the strip under the roll edits: velocity, pressure, glide,
chance, or the velocity range a note is picked from.

- **Drag** across the strip to write values.
- **Double-click** a value to put it back to its default.

## part.snap

What a note's start and length snap to.  **Alt** ignores it for one gesture.

## tool.snap

Whether notes snap to the grid beside it at all.  Off, they land where they
are let go, as with **Alt** held.

## tool.quantize

Note starts onto the snap grid.  **Ctrl-Q**.

## tool.legato

Each note runs to the next.  **Ctrl-G** — **Ctrl-L** sets the loop from a time
selection.

## tool.join

Notes of one pitch that touch, into one.  **Ctrl-J**.

## tool.chop

Splits at every grid line.  **Ctrl-E**.

## tool.invert

Mirrors the pitches about the middle of what is selected.

## tool.reverse

Mirrors the timing.

## tool.humanize

Nudges timing and velocity a little, so a written part sits less exactly.

## tool.fold

Shows only the pitches that have notes.  Nothing is moved; the rows between are
hidden.

## tool.fit

Fits the view to the notes and the loop, in both directions.

## tool.zoom

Zooms the time axis.  **Ctrl-wheel** over the roll does the same about the
pointer.

## part.banks

Which pattern of the stack is on show, and how many there are.  The `bank`
input picks between them while the patch runs, so a bank is a variation to
switch to rather than a place to keep spare work.  Where it has the song
playing another, **▶** says which.  **✕** deletes the one on show -- the
last one is reset instead -- and the bin deletes them all, after asking.
**▦** opens every pattern in a dialog, to pick, add, delete, reorder and save
several at once: a MIDI file of them, a track each.

## part.loop

Where the pattern repeats, in bars.  Drag either edge by its flag in the ruler
to set it.  Notes outside the loop are kept and drawn, but do not play.

On a CLIP it is the clip's loop, as a sample's is: how often the clip repeats on
its lane.
