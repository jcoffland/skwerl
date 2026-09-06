One input, two outputs: `gate` says which one it goes to, and the
other is silent.  The other half of the Input Switch, driven the
same way.

The gate is a **level**, not an edge: **0** is `signal0` and
anything above it `signal1`.  With nothing wired to it everything
goes to `signal0`.

The output nobody is on holds silence, not its last sample; Sample
Hold is for a hold.

## input.gate

Which output is fed: **0** for `signal0`, above **0** for
`signal1`.

Read per sample where the input is a signal or a pair, so the
switch may move within the block -- each output then holds what it
was given while the switch was on it and **0** for the rest.  A
scalar input makes the whole switch block-rate.

## input.signal

The signal to route.  Its type is what both outputs become; nothing
is converted on the way.

Inactive, it passes to `signal0` and `signal1` reads **0**.

## output.signal0

The input while the switch rests here, silence otherwise.

## output.signal1

The input while the gate is above **0**, silence otherwise.

## state.sel

A lamp beside each output, lit while the switch is on it.

Every sounding voice lights its own, so a chord split across both
outputs lights both.
