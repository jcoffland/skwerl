A delay whose times are note divisions of the transport tempo instead
of seconds -- reach for it when the repeats have to stay with the
tempo.  Everything past the times is Delay's, unchanged, `mix`
included.

## input.audio

The audio to delay.

## input.divL

The left channel's note value: **1/512** to **32/1**, with dotted
(**D**) and triplet (**T**) variants from **1/32** to **1/1**.  A
**1/4** is one beat -- **0.5000s** at 120 BPM.

The time is worked out per sample, so a tempo change moves the read
head as it happens, pitching the tail while it travels -- see
`smooth`.

The time stops at **8s**, so at 120 BPM **8/1** comes out the same as
**4/1**.

## input.divR

The right channel's note value.  Setting the two apart is what makes
the sides answer each other rather than land together.

## input.feedback

How much of the tap goes back into the line, **0** to **1.5**.

The loop loses a little on every pass whatever this says -- `damp`, a
soft clip and a DC trap all sit in it, and the clip bites harder the
hotter the signal.  At **1** a repeat comes back **0.66dB** down and
the tail still dies; **1.5** settles rather than running away.

## input.pong

Crosses the feedback, not the output, so the first repeat stays on
the side it arrived on and every pass after it swaps.

Against two divisions each side keeps its own time, so what crosses
arrives on the other side's clock.

## input.smooth

How slowly the read head follows a change in the delay time.  1% of a
new setting takes **0.01s** at **0**, **0.30s** at the default
**0.5**, **9.7s** at **1**.

The head moves proportionally to what is left to go, so a big jump
takes off: 120 BPM down to 90 on a **1/4** runs the line
*backwards* at **1.5x** for **61ms**, then forward but slowed.  At
**0.75** it never reverses; at **0** it is a click.

## input.damp

A one-pole low pass inside the feedback loop, so every pass comes
back darker than the last -- the first repeat excepted, since nothing
has been round the loop yet.  Even the top of the range is not a
bypass.

## input.mode

Fractional sample interpolator.

- `cubic` -- Catmull-Rom, four points.  The default and the flattest.
- `lagrange` -- four points, a little softer up top.
- `allpass` -- keeps the level, spends it on time instead.
- `linear` -- two points, the darkest.

## input.mix

Repeats against dry, **0** to **1**, a straight line either side of
the default **0.5**.  **1** is what a send wants, the mixer holding
the dry.

It sits past the line, not in it: the input is written and the loop
goes round whatever this says, so turning it down leaves the tail
running underneath rather than cutting it short.

## output.audio

The repeats over the dry, `mix` already applied, with nothing level
compensated -- see `feedback`.

Inside a voice it loses its line when the note ends: put it after the
voices are summed if the repeats must outlast the note.  The line is
**10.9s** at 48k whatever the division is -- **4MiB** a voice, the
most expensive component in the app to make polyphonic.
