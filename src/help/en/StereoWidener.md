Width from the SIDE alone: the mid passes through untouched, so the mono
sum is exactly the input at every setting of every knob.

The other half of that guarantee is that it cannot widen a mono source --
with no difference between the channels there is nothing here to work on.

## input.audio

The pair to widen.

## input.width

How much of the side survives.  **1** leaves it as it arrived, **0** is
mono, **2** is 6dB of side.

## input.decorr

Phase scatter across the side, from a cascade of all-pass sections.
Magnitude is flat at every setting, so this widens without touching the
spectrum -- or the mono sum.

## input.freq

Corner of a **12dB/octave** highpass on the side: everything below it is
mono.  At **20Hz** the side is untouched.

The most useful control here.  Decorrelated bass smears, eats headroom and
collapses on a fold-down, and width is heard against whatever the ear takes
as the centre -- so a narrow bottom is what makes the top sound wide.

## state.field

Width across the spectrum.  Height is `width`, where the curve leaves the
floor is `freq`, and the haze around it is `decorr` -- which is phase and
so has no height of its own.

In the panel the pointer reads out frequency and width.

## output.audio

The pair, decoded.  The level rises with `width`: the mid is never traded
away to pay for the side.
