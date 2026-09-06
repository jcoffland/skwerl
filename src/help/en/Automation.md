A stack of curves on the song's own timeline: one lane per thing that moves in
the mix.

Where a Curve is a shape a NOTE plays, a lane is a shape the SONG plays: it
runs off the transport, with no gate and no play mode, and one value goes to
every voice.

Set a lane's length before drawing on it: the length lives in the shape, in
bars, and is never rescaled.

## output.out

One signal per lane: the lane's value now, **0** to **1**.

Past its own end a lane holds its last value rather than wrapping.  One never
drawn on is flat **0** -- silence, not unity.

It starts as one lane and one port.  Patching that port reveals the next;
patching THAT brings the second lane into being, and every wire after adds one,
up to **64**.

A lane exists while something holds it, so unpatching the last one gives it
back -- unless it holds a curve or a name of its own, which keep it.  Deleting
from the middle is the lane's own menu.

## state.label

What the lane is called; empty, it shows the lane's number.

Loading a curve from the library renames the lane after the file.

## state.curve

One lane's shape.

On the face it is a thumbnail with the transport's position in it, as a
fraction of that lane's OWN length.  Clicking a lane opens the whole stack in
the panel below; the toolbar acts on the selected lane.

- **Drag** a point to move it, **click** to add one, **right-click** to remove.
- **Drag** the dot on a segment up or down to bend it, left or right to move the bend along it; double-click to straighten.
- **Alt** while dragging ignores the snap -- a point, the play head or the loop region alike.
- **Shift-click** or **shift-drag** selects several points and **Ctrl-click** takes one out; dragging one moves the group, clicking one leaves it selected alone, Delete removes them.
- **Ctrl-drag** a point copies it -- the group where it is in one -- along time, values and bends and all, into wherever it is dropped.
- **Drag** the top strip for a loop region, its ends to resize it, inside it to move it; below the strip moves the play head.
- **Double-click** below the strip to play from there.
- **Ctrl-wheel** zooms, **Shift-wheel** pans, a plain wheel scrolls the stack; **middle-drag** pans the timeline from anywhere in the grid.
- **Ctrl-Shift-wheel** sets lane height, **22** to **400** pixels.

**Length.**  The bars field is the selected lane's own, **0.25** to **65536**.
Neither the tempo nor the song's length ever touches a lane.  Snap is to the
timeline's grid across, at whatever step the bar's picker is set to -- the bar
itself down to **1/32** -- so on a short lane, set a finer step or hold **Alt**.

Opening the editor grows any lane shorter than the song, compensating every
point so nothing moves in time.

**The rest of the bar.**  Delete lane -- on the toolbar or the component's
context menu -- takes it out with its wires; the lanes under it come up a place
and the last lane stays.  The folder and the disk load and save the selected
lane: a file with its own length keeps it, one without covers the song.
