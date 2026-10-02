One clip's curve, filling the panel -- where the lane stack draws it a few dozen
pixels tall.  This is the view with room to shape it: Bezier handles, a grid
fine enough to aim at, and both of the lengths a clip has.  It is counted in
the song's bars, under a ruler, and worked as the piano roll is (see the curve
editor's own help).

The **loop** along the top is the PLAY REGION: the window into the curve that
the clip plays, which is the stretch of it you can see on the lane.  Drag its
edges in the ruler.  Moving one changes what is HEARD and nothing else -- the
curve keeps its length and every one of its points, and the clip stays as long
as it is.  A region shorter than the clip simply repeats more often inside it.
The edges snap to the grid unless **Alt** is held.

Run the clip's end past the curve's and the shape repeats, which is what the
dashed lines on the lane are showing.

Back, at the far left, returns to the lanes.  There is nothing to save: every
edit is already in the clip.

## tool.double

The curve again after itself, in twice the time.  What it plays is unchanged
where it already played; the repeat boundary moves out to make room for the
copy.

## tool.scale

Sets how long the curve is, in bars, and the tick says what happens to the
shape:

- **Scaled** -- it stretches to fit, so the same curve plays faster or slower.
- **Not scaled** -- it stays where it is in time.  Room added at the end is silent; room taken away is chopped off.

The clip is not touched either way: a shorter curve simply repeats more often
inside it.
