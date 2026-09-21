A stack of step lanes: one row per lane, one bar per step.  The row is drawn
over the LONGEST lane in the stack, so a step of the same size lands in the same
place on every one of them and the beats line up.

The bar acts on the SELECTED lane -- click a row to select it -- or on the
selected STEPS where any are picked out.  Clear, randomize, Delete and the copy
pair all narrow to a selection while there is one.

## part.lanes

The lanes.

- **Drag** a step to set it, across the row to paint several.
- **Right-drag** a step to put it back to nothing.
- **Double-click** a step to put that one back on its own.
- **Ctrl-Shift-wheel** makes the rows taller or shorter.

**Selecting steps** works as selecting notes does (see the mouse reference).
The selection spans lanes: it is cells, not a run on one row.

- **Shift-drag** a box across the rows: every step it covers joins the selection.
- **Shift-click** reaches from the last step touched to this one, lanes and all.
- **Ctrl-click** a step to put it in or out on its own.
- **Ctrl-drag** the selection to lay a copy of it where you drop it.
- **Escape**, or a click beside the lanes, lets the selection go.

A Shift-drag may be started anywhere in the pane -- the name column, the bar
numbers, the space under the last lane -- so a box can be begun without having
to find a step to begin it on.  A plain click on any of those lets the selection
go, since a lane is steps all the way across and has no empty space to click on.

A copy shows itself as you drag it: the block is drawn where it would land, and
sounds there, until you let go.  What falls past the end of a shorter lane is
lost.

**Dragging a step that is selected sets every selected step**, across every
lane in the selection -- so a block is levelled in one gesture.  A right-drag
on one clears them all the same way.  Dragging a step that is *not* selected
writes that one step and leaves the selection where it is.

## part.banks

Which set of lanes is on show, and how many there are.  The `bank` input picks
between them while the patch runs, so a bank is a variation to switch to.

## part.steps

How many steps the selected lane has, up to **1024**.  Lanes may differ: a
three-step lane against a four-step one is a polyrhythm.

## part.loop

Which steps a CLIP plays, first and last.  The clip loops that window and
repeats it for as long as it runs on the lane, so a sixteen-step pattern looped
over steps 1–4 is those four, four times a bar.

Only for a clip on a Lanes lane: a Beat Seq's own lanes play all of their steps
and use the transport for the rest.  It is the same play region a curve clip's
two markers move, counted here in steps.

## tool.double

Doubles the steps and repeats the pattern into the new half.

## tool.clear

Empties the selected lane -- or just the selected steps, wherever they are in
the stack, while any are picked out.  **Delete** does the same.

## tool.random

Rolls the lane again: every step of it gets a random value for whatever a drag
would edit -- its **Velocity**, or its **Length**.  With steps selected it
rolls only those, across every lane they are in.

What lies past a lane's own end is left where it is either way.

## part.div

What one step is worth, as a note value.  It is the whole of how fast the lane
runs against the tempo.

## part.mode

What a drag on a step edits: its **Velocity**, or its **Length**.

## tool.add-lane

A lane below the selected one, as long as the one it was added below -- a stack
is lanes against each other, and a new one at someone else's length lines up
with nothing.  Lanes are created as they are needed, so a component holds only
what has been used.

## tool.del-lane

Removes the selected lane, and any wires on it.

## tool.fit

Sizes the rows so every lane is in the window.

## tool.zoom

Taller or shorter rows.  **Ctrl-Shift-wheel** does the same.

## tool.sweep

A drag draws across every step it crosses, ramping any it skips over.  Off, a
drag sets only the step it started on.
