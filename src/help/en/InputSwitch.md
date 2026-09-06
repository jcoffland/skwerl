Two inputs, one output: `gate` says which one is on.  Nothing is
mixed and nothing is faded -- at any sample exactly one input is
on the output.

The gate is a **level**, not an edge: **0** is `signal0` and
anything above it `signal1`.  So it is something you set as much as
something you clock, and with nothing wired to it the switch rests
on `signal0`.

The Input Select is the same idea over N inputs, stepped by a
rising edge.  This is the pair, named outright.

## input.gate

Which input is on: **0** for `signal0`, above **0** for `signal1`.

Read per sample where the inputs are signals or pairs, so an
audio-rate gate really switches inside the block.  Two scalar
inputs make the whole switch block-rate and the gate is read at the
block's first sample.

Read per voice as well -- a switch behind a keyboard can be on a
different input for each note.

## input.signal0

The input the switch rests on.  It is also what the switch passes
through while it is inactive.

## input.signal1

The input a gate above **0** selects.

## output.signal

Whichever input the switch is on, sample by sample.

Its type is the wider of the two inputs, which need not agree: one
audio input makes the whole switch stereo, and the narrower one
arrives centred rather than on the left alone.

## state.sel

A lamp beside each input, lit while the switch is on it.

Every sounding voice lights its own, so a chord whose notes are on
different inputs lights both.
