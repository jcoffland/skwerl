A shape as breakpoints, with a bend between each pair -- a clip's curve, a
Curve's or a Map's, a transfer curve.  What the left button does is the
**tool**, at the head of the bar.

- **Drag** a point to move it, the selection with it; no point passes a neighbour it does not carry, and the two endpoints move only up and down.
- **Click** a point to select it, **Ctrl-click** to add or remove one, and click empty space to select nothing.
- **Drag** empty space to select what a band covers, replacing the selection; **Shift-drag** adds to it, whatever the tool.  The band goes when it is let go.
- **Drag** the dot on a segment to bend it: up and down for how much, left and right for where along the segment the bend sits.
- **Double-click** empty space to add a point, a point for Bezier handles -- again to cycle what they do -- and the dot on a segment to straighten it.
- **Right-click** a point to remove it, and the selection with it.  On a handle it removes the point the handle belongs to.
- **Ctrl-drag** copies what is dragged along the time axis; the copies keep their values and their bends.
- **Ctrl-C**, **Ctrl-X** and **Ctrl-V** copy, cut and paste points; a paste lands where the pointer last was.
- **Arrow keys** nudge the selection by a grid step; with **Shift**, by a bar or a tenth.
- **Shift-drag** locks to one axis, **Alt** ignores the snap.
- **Delete** removes what is selected.

The wheel scrolls time; over the value labels at the left it scrolls the value.
**Ctrl-wheel** zooms, **Shift** takes the other axis, and the middle button
pans.  Where there is a ruler, **drag** it to zoom and double-click it to fit.

The two endpoints are permanent: either end of the shape is moved by dragging
its point, not by adding one.  A clip's curve is the exception at its end: its
last point is only the furthest, and moves, goes, or is passed by a point
written beyond it (see the clip editor's help).  A shape holds at most 1024
points.

## tool.tool

What the left button does on the curve.  The digits **1**–**5** pick one.

- **Pointer** selects, and a **double-click** writes a point.
- **Select** drags a span of time and selects what is in it.  Where the curve is a clip's, the time buttons on its bar act on that span: set the loop from it (**Ctrl-L**), or delete, insert or duplicate that much time -- which changes how far the curve reaches.
- **Draw** writes a point where it is pressed and moves it while held.
- **Erase** removes the points it touches.
- **Cut** writes a point on the curve where it is pressed, the shape unchanged.

The tool is Pointer every time the editor opens.

## tool.log-time

Draws the time axis logarithmically, so a shape that spends most of its length
near zero can be seen and worked on.  The shape itself is unchanged.

## tool.snap

Points land on the grid.  **Alt** ignores it for one gesture.

## tool.grid

How fine the grid is, as a division of a bar -- or of the whole length, where
the curve is not counted in bars.

## tool.fit

The whole shape on show, across the width and up the height.

## tool.zoom

One step in or out.  **Ctrl-wheel** does the same about the pointer.

## tool.erase

Removes the selected points, as one step to undo.  Dead until something is
selected.

## tool.reset

Back to the default shape for whatever this curve is drawing.
