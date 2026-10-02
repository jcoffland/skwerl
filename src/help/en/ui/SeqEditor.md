One sequence of events: a Beat Seq's pattern on show, or a seq clip opened from
a Lanes lane.  A piano roll with one row and no pitch -- an event goes anywhere,
as long as it likes, and is drawn as tall as it is struck.

Every command acts on **the selection, else the whole sequence**, so nothing
has to be picked first.

## part.roll

The events, each a bar as tall as its velocity, the rest of its column dim
above it.  What the left button does here is the **tool**, at the head of the
bar above.

- **Drag** an event to move it, an end to resize; up and down sets how hard.
- An event is taken anywhere in its column, the dim part above it included.
- **Click** an event to select it, **Ctrl-click** to add or remove one.
- **Shift-drag** empty space to select a span of time, whatever the tool.
- **Right-click** an event to delete it, and the selection with it.
- **Ctrl-drag** copies what is dragged.
- **Shift-drag** locks to one axis, **Alt** ignores the snap.
- **Arrow keys** nudge the selection: along by the snap, up and down by a twentieth of the velocity; **Shift** by a bar or a quarter.
- **Drag** in the ruler to zoom, double-click it to fit.

On one row an event starting inside another **cuts it short** there, and two
starting together are one: what is left overlapping when a gesture ends is cut
the same way, which is what the sequence plays anyway.

## part.tool

What the left button does on the row.  The digits **1**–**5** pick one.

- **Pointer** selects, and a **double-click** writes an event one step long, as tall as the click is high.
- **Time** drags a span of time; its edges can be moved after.
- **Draw** writes an event per click, as tall as the click is high; dragging either way sizes it.
- **Erase** deletes what it touches.
- **Cut** splits an event at the nearest snap line, or at the pointer with **Alt**.

**Right-click inside a time range** for what can be done to that span: set the
loop from it (**Ctrl-L**), or delete, insert or duplicate that much time.

## part.gestures

The modifiers, in short.  They mean the same thing in every editor.

## tool.clear

Empties the bank.  One undo step.

## tool.double

Doubles the loop and copies its events in after it.

## part.snap

What an event's start and length snap to.  **Alt** ignores it for one gesture.

## tool.snap

Whether events snap to the grid beside it at all.  Off, they land where they
are let go, as with **Alt** held.

## tool.quantize

Event starts onto the snap grid.  **Ctrl-Q**.

## tool.legato

Each event runs to the next.  **Ctrl-T**.

## tool.duplicate

The events again, after themselves.  **Ctrl-D**.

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

Which per-event value the strip under the row edits: pressure, chance, or the
velocity range an event is picked from.  Velocity is the event's own height.

- **Drag** across the strip to write values.
- **Double-click** a value to put it back to its default.

## part.banks

Which pattern is on show, and how many there are.  Only on a Beat Seq: a clip
is one sequence.

## part.loop

Where the sequence repeats, in bars.  Drag either edge by its flag in the ruler
to set it.  Events outside the loop are kept and drawn, but do not play.
