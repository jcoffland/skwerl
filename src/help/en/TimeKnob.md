A small number on a log knob: `value` comes straight back out.

Constant with a short range and most of the travel spent at the
bottom of it -- see Constant for why a number is worth a component
of its own.  Pick this one where the destination wants something in
the low single figures and the interesting part is near zero: a
delay time, an attack, a length in seconds or beats.  Constant is
the one for a plain wide number, ValueKnob for a modulation depth.

It carries no unit of its own and shows a bare number to two
decimals.

## input.value

**0** to **8**, default **0**, logarithmic.  **3.17** octaves of
travel: a quarter round is **0.73**, half way is **2**, three
quarters is **4.2**, so the whole bottom half of the knob is 0 to
2.

Wired, the source replaces the knob and is read once a block --
anything faster than a block is not seen.

## output.value

`value`, one number per block per voice.
