This frame, drawn.

## tool.open

Opens a curve from the library into this frame, in the form it was saved in: a
file saved as bars opens as bars.  One that holds only points opens drawn.

## tool.save

Saves this frame to the library as it is -- drawn, bars or **f(x)** -- with its
points beside it, so anything that reads a curve as points can use it too.

## tool.double

The shape again after itself, in the same span: two copies where there was one.

What it is for is whatever reads the length from OUTSIDE the shape -- a Curve's
time base, a curve clip's repeat boundary.  Double the shape and double
that length and what plays is unchanged, with the period twice as long.
