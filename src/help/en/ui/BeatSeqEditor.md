One sequence of steps, one bar per step: a Beat Seq's pattern on show, or a
seq clip opened from a Lanes lane.

The bar acts on every step, or on the selected steps where any are picked
out.  Clear, randomize, Delete and the copy pair all narrow to a selection
while there is one.

## part.grid

The steps.

- **Drag** a step up and down to set it.
- **Right-drag** a step to put it back to nothing.
- **Double-click** a step to put that one back on its own.
- **Shift-drag** across the steps: every step it covers joins the selection.
- **Shift-click** reaches from the last step touched to this one.
- **Ctrl-click** a step to put it in or out on its own.
- **Ctrl-drag** the selection to lay a copy of it where you drop it.
- **Ctrl-C/X/V** copy, cut and paste the selection; a paste lands where it was last touched.  **Delete** clears it.
- **Escape** lets the selection go.

**Dragging a step that is selected sets every selected step**, so a block is
levelled in one gesture.  Dragging a step that is *not* selected writes that
one step and leaves the selection where it is.

A copy shows itself as you drag it, and sounds where it would land, until you
let go.  What falls past the last step is lost.

## part.banks

Which pattern is on show, and how many there are.  Only on a Beat Seq: a clip
is one sequence.

## part.steps

How many steps there are, up to **1024**.  Shrinking keeps the values past the
new end in case it grows again.

## tool.double

Doubles the steps and repeats the pattern into the new half.

## tool.clear

Empties every step, or just the selected ones.  **Delete** does the same.

## tool.random

Every step, or every selected one, gets a random value for whatever a drag
would edit -- its **Velocity**, or its **Length**.

## part.div

What one step is worth, as a note value.  With the step count it is the loop:
the steps repeat every `steps` × this.

## part.mode

What a drag on a step edits: its **Velocity**, or its **Length**.

## tool.sweep

A drag draws across every step it crosses, ramping any it skips over.  Off, a
drag sets only the step it started on.
