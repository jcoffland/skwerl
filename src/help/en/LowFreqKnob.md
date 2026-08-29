A modulation rate, as a component: `freq` comes straight back out.

FreqKnob with the range an LFO lives in, **0.01Hz** to **20Hz**,
and that is the whole reason to pick one over the other.  On a
FreqKnob everything up to 20Hz is the bottom **30%** of the travel,
so a rate is set in a few degrees of arc; here the same range is
the whole knob.  Above 20Hz, and for anything a note is tuned to,
FreqKnob is the one.

## input.freq

**0.01Hz** to **20Hz**, default **4Hz**, logarithmic.  **4.38**
octaves of travel: a quarter round is **1.16Hz**, half way is
**3.6Hz**, three quarters is **8.8Hz**.

The bottom of the range is a **100 second** cycle, and it reads as
**10 mHz** rather than in seconds.

Wired, the source replaces the knob and is read per sample.

## output.freq

`freq`, one sample per sample per voice.

It carries whether it is constant.  A varying source wired in makes
it vary again; one that is itself constant leaves it constant.
