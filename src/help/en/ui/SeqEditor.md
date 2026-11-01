One sequence of events: a Beat Seq's pattern on show, or a seq clip opened from
a Lanes lane.  A piano roll with one row and no pitch -- an event goes anywhere,
as long as it likes, and is drawn as tall as it is struck.

Every command acts on **the selection, else the whole sequence**, so nothing
has to be picked first.

## part.roll

The events, each a bar as tall as the value the **mode** sets -- velocity,
unless another is picked -- the rest of its column dim above it.  What the left
button does here is the **tool**, at the head of the bar above, and what a drag
on an event does is the **mode**, in the bottom left corner.

- **Drag** an event to move it in time, an end to resize, with the mode on **Move**.
- An event is taken anywhere in its column, the dim part above it included.
- **Click** an event to select it, **Ctrl-click** to add or remove one.
- **Shift-drag** empty space to select a span of time, whatever the tool.
- **Right-click** an event to delete it, and the selection with it.
- **Ctrl-drag** copies what is dragged.
- **Shift-drag** locks to one axis, **Alt** ignores the snap.
- **Arrow keys** nudge the selection: along by the snap, up and down by a twentieth of the mode's value; **Shift** by a bar or a quarter.
- **Drag** in the ruler to zoom, double-click it to fit.

On one row an event starting inside another **cuts it short** there, and two
starting together are one: what is left overlapping when a gesture ends is cut
the same way, which is what the sequence plays anyway.

## part.tool

What the left button does on the row.  The digits **1**–**5** pick one.

- **Pointer** selects, and a **double-click** writes an event one step long.
- **Select** drags a span of time, and selects what is in it; its edges can be moved after.
- **Draw** writes an event per click; dragging either way sizes it.
- **Erase** deletes what it touches.
- **Cut** splits an event at the nearest snap line, or at the pointer with **Alt**.

A new event is as hard as the click is high in **Vel**, and at the default
otherwise.

The time buttons on the bar below act on a Select span, else on the time the
selected events cover (see each one's help).

## tool.clear

Deletes the selection, else empties the bank.  One undo step.

## tool.double

The selected time again, straight after it, over whatever events are there --
nothing is pushed along, and the selection moves on to the copy, so pressing it
again fills the next span.  The selected time is the **Select** span, else from
the first selected event to the end of the last, rounded up to the grid.
With nothing selected, the loop is doubled and its events copied in after it.
**Ctrl-D**.

## tool.loopToSel

Sets the loop to the selected time: the span the **Select** tool marked out,
else from the first selected event to the end of the last.  **Ctrl-L**.

## tool.deleteTime

Takes the selected time out and closes the gap: everything after it moves back
by as much, the loop's edges with it.

## tool.insertTime

Opens as much time as is selected, at its start: everything after it moves on.


## part.snap

What an event's start and length snap to.  **Alt** ignores it for one gesture.

## tool.snap

Whether events snap to the grid beside it at all.  Off, they land where they
are let go, as with **Alt** held.

## tool.quantize

Event starts onto the snap grid.  **Ctrl-Q**.

## tool.legato

Each event runs to the next.  **Ctrl-G**.

## tool.join

Events that touch, into one.  **Ctrl-J**.

## tool.chop

Splits at every grid line.  **Ctrl-E**.

## tool.reverse

Mirrors the timing.

## tool.humanize

Nudges timing and velocity a little, so a written part sits less exactly.

## tool.fit

Fits the view to the events and the loop.

## tool.zoom

Zooms the time axis.  **Ctrl-wheel** over the row does the same about the
pointer.

## part.expr

What a drag on an event does, and what the bars show.

- **Move** -- drag events in time; the bars are velocity.  Every open starts here.
- **Vel** -- how hard each event is struck.
- **Press** -- its pressure.
- **Chance** -- how likely it is to play each time round.
- **Velocity Range** -- how far its velocity is varied each time it plays, so a loop is never quite the same twice.

In all but Move the bars are that value, each in its own color, and an event
does not move: **drag** one up and down to set it, and across others to set
them too.  On a selected event the whole selection is set.  **Double-click**
an event to put its value back to the default.

## part.banks

Which pattern is on show, and how many there are.  Only on a Beat Seq: a clip
is one sequence.  Where the `bank` input has the song playing another, **▶**
says which.  **▦** opens every sequence in a dialog, to pick, add, delete,
reorder and save several at once, as one `.skwerl-seq`.

## part.loop

Where the sequence repeats, in bars.  Drag either edge by its flag in the ruler
to set it.  Events outside the loop are kept and drawn, but do not play.
