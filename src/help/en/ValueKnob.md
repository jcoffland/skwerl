A number between **-1** and **1**, as a component: `value` comes
straight back out.

Constant with the range a modulation signal is expected in -- see
Constant for why a number is worth a component of its own.  That
range is the reason to pick this one: a port in `Offset` or `Scale`
reads a wire as **-1**..**1** around its own control, so the whole
of this knob's travel is exactly what such a port can be moved by.

It is linear and it rests at **0**, in the middle of the travel,
which in `Offset` is where a modulation source does nothing.  In
`Scale` a zero is the bottom of the sweep, not the middle of it.
Constant is the one for a wide number, TimeKnob for a small
positive one.

## input.value

**-1** to **1**, default **0**, linear.  A bare number to two
decimals, with no unit of its own.

Wired, the source replaces the knob and is read once a block -- a
signal driven in here is sampled at block rate, not per sample.

## output.value

`value`, one number per block per voice.
