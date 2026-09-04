A stereo delay line: one time per channel, up to **8s**, with a
feedback loop that can cross the two.  `mix` holds the repeats
against the audio that made them, so it sits in a chain as readily as
on a send.  Echo is the same DSP with the times as note divisions of
the tempo.

## input.audio

The audio to delay.

## input.delayL

The left channel's delay, **0** to **8s**.  A change glides rather
than jumps -- see `smooth`.

At **0** the head reads the sample being written, so an untouched
Delay is an exact passthrough.

## input.delayR

The right channel's delay.  Nothing links the two times; `pong` links
the feedback.

## input.feedback

How much of the tap goes back into the line, **0** to **1.5**.

The loop loses a little on every pass whatever this says -- `damp`, a
soft clip and a DC trap all sit in it, and the clip bites harder the
hotter the signal.  At **1** a repeat comes back **0.66dB** down and
the tail still dies; **1.5** settles rather than running away.

## input.pong

Crosses the feedback, not the output, so the first repeat stays on
the side it arrived on and every pass after it swaps.

## input.smooth

How slowly the read head follows a change in `delayL` or `delayR`.
1% of a new setting takes **0.01s** at **0**, **0.30s** at the
default **0.5**, **9.7s** at **1**.

The head moves at a rate proportional to what is left to go, so a big
jump takes off: **0.5s** to **0.667s** at the default runs the line
*backwards* at **1.5x** for **61ms**, then forward but slowed.  At
**0.75** it never reverses at all; at **0** it is a click.

## input.damp

A one-pole low pass inside the feedback loop, so every pass comes
back darker than the last -- the first repeat excepted, since nothing
has been round the loop yet.  Even the top of the range is not a
bypass.

## input.mode

Which interpolator reads the fractional part of the delay; at a whole
number of samples they all read the same sample.

- `cubic` -- four points, Catmull-Rom.  The default and the flattest.
- `lagrange` -- four points, a little softer up top.
- `allpass` -- keeps the level, spends it on time instead.
- `linear` -- two points, the darkest by some way.

`allpass` carries state from the delay it was last set to: the mode
for a time that stays put, not one to sweep.

## input.mix

Repeats against dry, **0** to **1**, a straight line either side of
the default **0.5**.  **1** is what a send wants, the mixer holding
the dry.

It sits past the line, not in it: the input is written and the loop
goes round whatever this says, so turning it down leaves the tail
running underneath rather than cutting it short, and turning it back
up finds the tail where it would have been.

## output.audio

The repeats over the dry, `mix` already applied, with nothing level
compensated -- see `feedback`.

Inside a voice it loses its line when the note ends: put it after the
voices are summed if the repeats must outlast the note.  The line is
**10.9s** at 48k whatever the time is -- **4MiB** a voice, the most
expensive component in the app to make polyphonic.
