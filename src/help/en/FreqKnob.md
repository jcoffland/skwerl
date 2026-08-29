A frequency, as a component: `freq` comes straight back out.

Constant with a frequency's range, curve and readout -- see
Constant for why a number is worth a component of its own.  Two
things make it the one to pick: the range is **0.1Hz** to **20kHz**
on a log knob, so a rate or a cutoff is set where the ear puts it;
and it is a SIGNAL, read every sample rather than once a block.

An Automation lane is **0**..**1** and a raw wire arrives in the
destination's own units, so a lane into a frequency port parks at
its minimum; a knob in front, with a mod depth, maps it onto the
range.

## input.freq

**0.1Hz** to **20kHz**, default **4Hz**, logarithmic.

That is **14.15** octaves of travel, loaded towards the bottom: a
quarter round is **11.8Hz**, half way is **147Hz**, three quarters
is **1.72kHz**.

Wired, the source replaces the knob and is read per sample.

## output.freq

`freq`, one sample per sample per voice.

It carries whether it is constant, so a reader can work once
instead of 128 times.  A varying source wired in makes it vary
again; one that is itself constant leaves it constant.
