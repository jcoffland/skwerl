A stack of step lanes: one row per lane, one bar per step.  The row is drawn
over the LONGEST lane in the stack, so a step of the same size lands in the same
place on every one of them and the beats line up.

The bar acts on the SELECTED lane -- click a row to select it.

## part.lanes

The lanes.

- **Drag** a step to set it, across the row to paint several.
- **Right-click** a step to put it back to nothing.
- **Shift-drag** a step for a fine adjustment.
- **Ctrl-Shift-wheel** makes the rows taller or shorter.

## part.banks

Which set of lanes is on show, and how many there are.  The `bank` input picks
between them while the patch runs, so a bank is a variation to switch to.

## part.steps

How many steps the selected lane has, up to **1024**.  Lanes may differ: a
three-step lane against a four-step one is a polyrhythm.

## tool.double

Doubles the steps and repeats the pattern into the new half.

## tool.clear

Empties the selected lane.

## part.div

What one step is worth, as a note value.  It is the whole of how fast the lane
runs against the tempo.

## part.mode

What a drag on a step edits: its **Velocity**, or its **Length**.

## tool.add-lane

A lane below the selected one.  Lanes are created as they are needed, so a
component holds only what has been used.

## tool.del-lane

Removes the selected lane, and any wires on it.

## tool.fit

Sizes the rows so every lane is in the window.

## tool.zoom

Taller or shorter rows.  **Ctrl-Shift-wheel** does the same.

## tool.sweep

A drag draws across every step it crosses, ramping any it skips over.  Off, a
drag sets only the step it started on.
