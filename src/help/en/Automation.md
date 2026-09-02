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
up to **64**.  Unpatching takes none away.

## state.label

What the lane is called; empty, it shows the lane's number.

Loading a curve from the library renames the lane after the file.

## state.curve

One lane's shape.

On the face it is a thumbnail with the transport's position in it, as a
fraction of that lane's OWN length.  Clicking a lane opens the whole stack in
the panel below; the toolbar acts on the selected lane.

- **Drag** a point to move it, **click** to add one, **right-click** to remove.
- **Drag** a segment's midpoint dot to bend it, double-click to straighten.
- **Double-click** a point for Bezier handles, and again to cycle its mode.
- **Alt** while dragging ignores the snap.
- **Shift-click** or **shift-drag** selects several points and **Ctrl-click** takes one out; dragging one moves the group, Delete removes it.
- **Drag** the top strip for a loop region, below it to move the play head.
- **Double-click** below the strip to play from there.
- **Ctrl-wheel** zooms, **Shift-wheel** pans, a plain wheel scrolls the stack; **middle-drag** pans the timeline from anywhere in the grid.
- **Ctrl-Shift-wheel** sets lane height, **22** to **400** pixels.

**Length.**  The bars field is the selected lane's own, **0.25** to **65536**.
Neither the tempo nor the song's length ever touches a lane.  Snap is to whole
bars across, so on a lane a bar or shorter nothing can be placed until snap is
off.

Opening the editor grows any lane shorter than the song, compensating every
point so nothing moves in time.

**The rest of the bar.**  Delete lane -- on the toolbar or the component's
context menu -- takes it out with its wires; the lanes under it come up a place
and the last lane stays.  The folder and the disk load and save the selected
lane: a file with its own length keeps it, one without covers the song.
