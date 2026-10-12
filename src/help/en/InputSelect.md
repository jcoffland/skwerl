N inputs, one output: whichever input the switch is on is what
leaves.  Settled, exactly one input is on the output; the knob is
how long it takes to fade across to the next.

It grows as it is wired: wiring `in0` reveals `in1`, and so on up
to **32**.  The last dot is the spare, the reach for the next one.

Unwiring gives an input back the same way: an input exists while
something holds it, so the one on the end goes when its wire does.
Deleting one from the MIDDLE is the component's own menu, which
brings every input above it down a place, wires and all.

`gate` and `phase` are the only things that move it; with neither
driven the switch sits on `in0`.

## input.gate

Steps to the next input on every rising edge, and wraps.

Read per sample, and per voice -- a switch behind a keyboard walks
its inputs a note at a time.

The wrap is over the inputs in the count, the ones with a lamp; the
spare joins when it is wired.

## input.phase

Names an input outright: **0**..**1** divided evenly between them,
each boundary belonging to the port above it.  Below **0** is the
first, **1** and above the last.

Wired, it wins.  `gate` goes on being tracked but decides nothing.

## input.fade

How long the switch takes to cross from one input to the next, in
ms.  **0** is a cut, the switch as it always was.

The cross is equal power, so two unrelated sources hold their level
through it.  Switching again part way through carries on from where
the fade had got to, with no step.

## input.in

One of the inputs to choose between.  `in0` is also what the switch
passes through while it is inactive.

Each takes its type from what is wired to it, and they need not
agree: the output is the widest of them, so one audio input makes
the whole switch stereo and the narrower ones arrive centred.

## output.out

Whichever input the switch is on, sample by sample.

## state.sel

A lamp on each input's row, showing where the switch was when the
block ended.

Every sounding voice lights its own, so a chord on a four-way
switch is four lamps.
