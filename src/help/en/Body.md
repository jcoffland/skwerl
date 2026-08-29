The box in front of a string: eleven peaking bells and a low shelf at a
cello's frequencies -- the violin family's signature, not any one instrument.

Bells in SERIES, not bandpasses in parallel: a box's response is a flat path
with humps in it, so there is nothing to mix and no dry/wet: every level at
**0dB** is a bypass.  `air`, `wood` and `hill` are dB at their modes' own
centres.

Set `size` first.  It moves the frequencies every other knob is aimed at.

## input.audio

The audio to put in a box -- anything, not only a string.

## input.size

How big the box is, as a multiple of a cello's: a violin near **0.55**, a
viola **0.75**, a bass **1.6**.

It scales the box modes and `lo` with them, but NOT the bridge hill, which is
why the whole family has its hill in the same octave.

## input.air

The two air resonances, **98Hz** and **145Hz** at `size` **1**.  What puts a
box under a low note.

## input.wood

The main corpus modes and the cluster over them, **175Hz** to **580Hz** at
`size` **1**.  Seven of the eleven, and the body of the sound.

## input.hill

The transition hill at **850Hz** and the bridge hill at **2300Hz**.  The
bridge hill is the only mode `size` does not move.

## input.lo

A low shelf under the lowest air mode, where a box radiates almost nothing --
most of why a cello's bottom C has so little fundamental.

Its corner IS the lowest air mode, so at the default **-9dB** it takes 4.5dB
back off whatever `air` is set to, and it moves with `size`: 45Hz is 8.6dB
down at the defaults, only 3.7dB at `size` **2**.

## input.damp

What every mode's Q is multiplied by: **3x** at **0**, **0.3x** at **1**.  A
live instrument and a plywood box differ only in Q.

What comes down as this goes up is the ring: the tail is 25dB down after about
0.4s at **0** and 0.07s at **1**.

It is not a level control and it moves the level anyway: broad modes overlap,
so 175Hz reads 8.1dB at **0** and 14.6dB at **1**.  A dead box is a louder
box.

## output.audio

Nothing is normalized and the bands add up: at the defaults about **10dB** up
around 175Hz and 8dB down at 60Hz, so a trim belongs after this.
