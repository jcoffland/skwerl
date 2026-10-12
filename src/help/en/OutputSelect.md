One input, N outputs: the input goes to whichever output the switch
is on.  The other half of the Input Select, driven the same way;
the knob is how long it takes to fade across to the next.

An output nobody is on holds silence, not its last sample; Sample
Hold is for a hold.

It grows as it is wired: patching `out0` reveals `out1`, up to
**32**, and the last dot is always the spare.  Unpatching the last
one gives it back; deleting from the middle is the component's own
menu.

`gate` and `phase` are the only things that move it; with neither
driven everything goes to `out0`.

## input.in

The signal to route.  Its type is what every output becomes;
nothing is converted on the way.

Inactive, it passes to `out0` and the rest read **0**.

## input.gate

Steps to the next output on every rising edge, and wraps.

Read per sample where `in` is a signal or a pair.  A scalar `in`
makes the whole switch block-rate: the gate is read at the block's
first sample and moves once.

The wrap is over the outputs in the count, the ones with a lamp;
the spare joins when it is wired.

## input.phase

Names an output outright: **0**..**1** divided evenly between them,
each boundary belonging to the port above it.

Wired, it wins -- `gate` goes on being tracked but decides nothing.

## input.fade

How long the input takes to cross from one output to the next, in
ms.  **0** is a cut, the switch as it always was.

The cross is equal power: right where the outputs go to separate
places, **+3** dB at its middle where they are summed again.
Switching again part way through carries on from where the fade had
got to, with no step.

## output.out

`in` while the switch is on this output, silence otherwise.

## state.sel

The lamp beside each output, showing where the switch was when the
block ended.  Every sounding voice lights its own, so a chord on a
four-way switch is four lamps.
