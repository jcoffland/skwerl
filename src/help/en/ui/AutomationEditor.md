A stack of curve lanes, each drawn over its own number of bars.  A lane's length
lives in the lane, not in the song: a two-bar shape stays two bars long whatever
the song does around it.

The bar acts on the SELECTED lane -- click a lane to select it.

## part.label

What this lane is called.  It is the name its output port takes, so naming a
lane names the wire that comes off it.

## tool.snap

Points, the play head and the loop region all land on the grid beside it.
**Alt** ignores it for one gesture, wherever it is dragged.

## part.snap

What that grid is: the bar, or a note division of it.

## tool.reset-lane

Empties the selected lane back to a flat line.

## tool.del-lane

Removes the selected lane, and any wires on it.

## part.bars

How many bars the selected lane is drawn over.  Changing it does not rescale
the shape: the points keep their positions and the lane's end moves.

## tool.fit

Sizes the lanes so all of them are in the window.

## tool.zoom

Taller or shorter lanes.  **Ctrl-Shift-wheel** does the same.

## part.readout

Where the pointer is, and what the lane under it is worth there.
