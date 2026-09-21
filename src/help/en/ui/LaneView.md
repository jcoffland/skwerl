A shape as breakpoints, with a bend between each pair.  One lane on its own, or a stack of them on one time axis -- the same picture and the same gestures either way.

- **Double-click** empty space to add a point, as a double-click writes a note on the piano roll.
- **Drag** a point to move it, empty space to band what the box covers.  In a STACK the band takes CLIPS, as one on the grid takes components -- the points inside a clip are the clip editor's.  Either way it reaches ACROSS lanes, and what it takes moves and deletes as one thing, in one step to undo.
- **Drag** the dot on a segment to bend it: up and down for how much, left and right for where along the segment the bend sits.
- **Click** a point to select it without moving it.
- **Shift-click** to group points, or clips; **Shift-drag** empty space adds what the box covers to the group, where a plain drag would replace it.  Shift only ever ADDS -- taking one back out is Ctrl-click.
- **Click** a point with nothing held to leave that one selected and no other.
- **Ctrl-drag** a point copies it along the time axis, the whole group where the point is in one -- across every lane the group spans, exactly as Delete takes it, and as one step to undo.  The copies keep their values and their bends and go in where they are dropped.  **Ctrl-click** takes one point in or out of the group.
- **Double-click** a point for Bezier handles, again to cycle what they do.  Not in an Automation lane: a handle reaches outside the row it would be drawn in, so a lane bends with the dot alone.
- **Double-click** the dot on a segment to straighten it.
- **Right-click** a point to remove it.  On a handle it removes the point the handle belongs to, which is what was under the pointer before the handles appeared.
- **Alt** ignores the snap for the whole gesture.
- **Wheel** zooms about the pointer, **middle-drag** pans.
- **Delete** removes what is selected, in every lane it is selected in.

The two endpoints are permanent: either end of the shape is moved by dragging
its point, not by adding one.

A shape holds at most 128 points.  A copy that would pass it is refused whole
rather than laid down in part, and says so.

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

Removes the grouped points, across every lane they are grouped in and as one
step to undo.  Dead until something is grouped, which is also what says the
group is a thing this bar acts on.

## tool.reset

Back to the default shape for whatever this curve is drawing.
