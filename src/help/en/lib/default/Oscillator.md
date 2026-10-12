A Phase Gen and a Waveshaper already wired together: the plain
oscillator -- sine, triangle, saw or square, at whatever pitch `freq`
is given.

Reach for it wherever a note wants a tone and one of the four waves will
do.  Wavetable Osc is the same pairing with a sampled table in place of
the shaper, Harmonics with an authored series of partials -- the shipped
Sub Bass is built on one -- and LFO is this shaper over the transport's
beat rather than over a frequency.

Wire `freq` first.  It has no value of its own, and with nothing there
the ramp stands still and everything after it holds one sample for ever.

`freq`, `gate`, `fm`, `sync`, `retrig`, `stereo` and `lin/exp FM` decide where the
ramp is; `mode`, `width`, `pm`, `smooth` and `bipolar` decide what is
made of it.
