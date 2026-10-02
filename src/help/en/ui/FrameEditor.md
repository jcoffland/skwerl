One shape, or a run of up to 256 of them, and the same editor for both.  A
frame is authored one way -- drawn, harmonics, an equation -- and how it is
authored is what the bar says.

## tool.edit

Edits the frames: one frame at a time, with its plot beside the bars that
describe it.  Off, the whole document is on show at once, every frame as the
surface they make.  On a Wavetable this edits the FILE the oscillator plays,
and every oscillator playing it hears the change once it is saved.

## tool.add

Another frame after this one -- a copy of it, or an empty one authored any of
the ways offered.

## tool.del

Removes this frame.  The last one cannot be removed: a document is at least one
shape.

## tool.convert

How this frame is authored: **bars** by Chebyshev or by Fourier, **f(x)**, or
**draw**.  Every switch converts what is already there, so a drawn shape read as
harmonics keeps the sound and gains the bars -- but a conversion is not a
two-way trip, and going back does not recover what the first one dropped.

## tool.curve

Transforms this frame's harmonics -- flip, mirror, odd or even only, soften,
and in Chebyshev bend.  Flip, mirror, odd, even and soften are exact in both
kinds of bars.  Bend warps the curve and reads it back as bars, which can lose
what does not fit.

## tool.sweep-bars

**On**, a drag across the bars sets every one it crosses, ramping any it
skips.  **Off**, a drag holds to the bar it started on, so a hand that strays
sideways does not change its neighbours.

## part.equation

An expression in **x**, the input over **-1** to **1**.  **m** is where this
frame sits in the document, **0** to **1**, and **i** is its index -- so one
expression can describe every frame.

## tool.sweep

Puts this expression on every frame.  With **m** in it, each frame gets its own
shape from its own position.

## part.pick

Which frame is being edited.
