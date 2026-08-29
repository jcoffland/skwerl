A number, as a component: `value` comes straight back out.

Every port already holds a value of its own, so this is not for setting one --
it is for setting one in ONE place: a single knob five ports follow, and one
thing to automate or MIDI map instead of five.

It arrives in the destination's own units.  A port with no mod depth takes a
wire raw and clamps it to its own range, so **3000** into a frequency is
3000Hz; one in `Offset` or `Scale` reads it as -1..1 around its own control
instead.

## input.value

**-10000** to **10000**, default **1**, no unit of its own.  Wired, the source
replaces the knob and is read once a block, so a signal driven in here is
sampled at block rate, not per sample.

## output.value

`value`, one number per block per voice.
