A shape as breakpoints, with a bend between each pair.

- **Drag** empty space to add a point and place it, a point to move it.
- **Drag** the dot on a segment to bend it: up and down for how much, left and right for where along the segment the bend sits.
- **Click** a point to select it without moving it.
- **Shift-click** to group points; **Shift-drag** empty space to band them.
- **Click** a point with nothing held to leave that one selected and no other.
- **Ctrl-drag** a point copies it along the time axis, the whole group where the point is in one; the copies keep their values and their bends and go in where they are dropped.  **Ctrl-click** takes one point in or out of the group.
- **Double-click** a point for Bezier handles, again to cycle what they do.  Not in an Automation lane: a handle reaches outside the row it would be drawn in, so a lane bends with the dot alone.
- **Right-click** a point to remove it, or a handle to drop it.
- **Alt** ignores the snap for the whole gesture.
- **Wheel** zooms about the pointer, **middle-drag** pans.
- **Delete** removes what is selected.

The two endpoints are permanent: either end of the shape is moved by dragging
its point, not by adding one.

## tool.log-time

Draws the time axis logarithmically, so a shape that spends most of its length
near zero can be seen and worked on.  The shape itself is unchanged.

## tool.snap

Points land on the grid.  **Alt** ignores it for one gesture.

## tool.grid

How fine the grid is, as a division of the whole length.

## tool.fit

Back to the whole shape, after a zoom.

## tool.erase

Removes the grouped points.  Dead until something is grouped, which is also
what says the group is a thing this bar acts on.

## tool.reset

Back to the default shape for whatever this curve is drawing.
