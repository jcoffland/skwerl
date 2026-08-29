A cello: an envelope times velocity drawn across a bowed string, into a
body.

The bow makes its own tone, so there is nothing to pluck and no
excitation to patch -- the envelope on `bow` IS the playing.  The body
is eleven resonances at a cello's frequencies, and `size` is a multiple
of a cello's box: **0.55** a violin, **0.75** a viola, **1.6** a double
bass.

Wire `freq`, `gate` and `vel` -- all three.  `vel` multiplies the
envelope and has no value of its own, so with nothing wired there the
bow never leaves the bottom of its range and the instrument measures
**32dB** under the same note played properly.

`bow` is the loudness and `force` the tone.  `attack`, `release` and
`sus` shape the stroke; `decay`, `bright`, `noise`, `pos`, `mute` and
`symp` are the string; `size`, `wood`, `air` and `hill` are the box.

## input.bow

The ceiling of the stroke, not the speed itself: the envelope times
`vel` sweeps the bow between the bottom of its range and this.

Down is quieter and, over the top of the range, nothing else -- **52dB**
across.  The bottom two octaves are a bow too slow to hold the motion,
ringing the string rather than a sawtooth.

## input.decay

The string's own ring with the bow off it; under the bow, the loss the
bow has to make up.  `mute` replaces it the moment the gate falls, which
is why `release` is not the end of the note.

It sits at the end of the envelope's row, after `release`, and is NOT
the D of an ADSR -- the envelope's own decay stage is not on this face.

## input.gate

Two jobs.  It runs the envelope, which draws the bow, and it reaches the
string: on the falling edge `mute` replaces `decay`, and a rising edge
at a NEW pitch clears the delay lines.  The same pitch again is not
cleared -- a bow returning to a string still sounding.

## input.vel

Multiplies the envelope before it reaches the bow: how hard the note is
played, not how loud it is afterwards.  Halving it is **6dB** down.

Wire-only, with no value behind it: unwired it reads 0, the product is
0, and the bow sits at the bottom of its range.
