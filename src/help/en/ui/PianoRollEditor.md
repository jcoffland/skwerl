A pattern of notes, over the bars it plays across.  Everything on the top bar
is about the pattern as a whole; the second bar is what is done to the notes in
it.

Every command acts on **the selection, else the whole pattern**, so nothing has
to be picked first.

## part.roll

The notes.

- **Drag** empty space to write a note, its body to move it, its end to resize.
- **Click** a note to select it, **Ctrl-click** to add or remove one.
- **Shift-drag** empty space to select a region.
- **Right-click** a note to delete it, and the selection with it.
- **Ctrl-drag** copies what is dragged.
- **Shift-drag** locks to one axis, **Alt** ignores the snap.
- **Alt-wheel** sets velocity, **Ctrl-wheel** zooms.
- **Arrow keys** nudge the selection; with **Shift**, by an octave or a bar.
- **Drag** in the ruler to zoom, double-click it to fit.
- **Double-click** a key at the left to select every note of that pitch.

## part.gestures

The modifiers, in short.  They mean the same thing in every editor.

## tool.open

Loads a pattern from the library into this bank.

## tool.save

Saves this bank's pattern to the library.

## tool.clear

Empties the bank.  One undo step.

## tool.record

Writes what is played in live, while the transport runs.

## tool.step

Writes what is played in one step at a time, without the transport running.
The **right arrow** leaves a rest, the **left arrow** takes the last step back.

## part.channel

Which MIDI channel to listen to while recording or stepping.  **Omni** takes
any of them.

## part.bars

How long the pattern is, in bars.  Shortening it leaves the notes past the end
alone: they stop playing, and are there again if it is lengthened.

## tool.double

Doubles the length and repeats the pattern into the new half.

## part.scale

The root and the scale, which decide which rows are drawn as in-key.  On their
own they only mark the roll; `lock` is what makes them bind.

## tool.lock

Notes snap to the scale as they are written and moved.  Off, the scale is a
guide and nothing more.

## part.lane

Which per-note value the strip under the roll edits: velocity, pressure, glide,
chance, or the velocity range a note is picked from.

- **Drag** across the strip to write values.
- **Double-click** a value to put it back to its default.

## part.snap

What a note's start and length snap to.  **Alt** ignores it for one gesture.

## tool.undo

Steps this pattern's own history.  **Ctrl-Z** while the editor is focused.

The whole editing session is one step on the project's history, so leaving the
editor and undoing takes back everything done in here.

## tool.redo

Forward again through this pattern's history.  **Ctrl-Y**.

## tool.quantize

Note starts onto the snap grid.  **Ctrl-Q**.

## tool.legato

Each note runs to the next.  **Ctrl-L**.

## tool.duplicate

The notes again, after themselves.  **Ctrl-D**.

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

Fits the view to the notes, in both directions.

## tool.zoom

Zooms the time axis.  **Ctrl-wheel** does the same about the pointer.

## part.banks

Which pattern of the stack is on show, and how many there are.  The `bank`
input picks between them while the patch runs, so a bank is a variation to
switch to rather than a place to keep spare work.

## part.loop

Where the pattern repeats, in bars.  Drag the markers in the ruler to set it.
