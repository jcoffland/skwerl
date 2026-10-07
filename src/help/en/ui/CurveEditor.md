One clip's curve, filling the panel -- where the lane stack draws it a few dozen
pixels tall.  This is the view with room to shape it: Bezier handles, and a grid
fine enough to aim at.  It is counted in the song's bars, under a ruler, and
worked as the piano roll is (see the curve editor's own help).

A curve reaches as far as its furthest point.  The view reaches twice that,
shaded past the end: write a point out there, or drag the last one, and the
curve goes that much further.

The **loop** along the top is what the clip plays: the stretch of the curve you
can see on the lane, repeated.  Drag its edges in the ruler.  It stays where it
is put -- moving, adding or deleting points never moves it -- and moving it
changes what is HEARD and not a point of the curve.  A loop shorter than the
clip simply repeats more often inside it; one dragged past the furthest point
holds the last value out to its end.  The edges snap to the grid unless **Alt**
is held.

Run the clip's end past the loop's and the shape repeats, which is what the
dashed lines on the lane are showing.

Back, at the far left, returns to the lanes.  There is nothing to save: every
edit is already in the clip.

## tool.double

With time selected -- the **Select** span, else from the first selected point
to the last -- that time again straight after it, what follows moving on to
make room.  Otherwise the curve again after itself, from where it reaches: what it plays is unchanged
where it already played; a loop of the whole curve takes in the copy, and one
of part of it stays where it is.

## tool.loopToSel

Sets the loop to the selected time: the span the **Select** tool marked out,
else from the first selected point to the last.  **Ctrl-L**.

## tool.deleteTime

Takes the selected time out and closes the gap: everything after it moves back
by as much, the loop's edges with it.

## tool.insertTime

Opens as much time as is selected, at its start: everything after it moves on.
