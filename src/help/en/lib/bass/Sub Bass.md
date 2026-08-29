A sub-bass voice: an additive oscillator through a saturator, a
rattling noise layer beside it, and one envelope over both.

The oscillator is a Harmonics on the `sub` series -- the first three odd
harmonics at **1**, **1/3** and **1/5** -- so a speaker too small for
the fundamental still plays the note.  The noise layer is white noise,
high-passed and ring-modulated by the note itself, so it is pitched
rather than hissing under it.

Wire `freq` and `gate`, then set `level` and `noise` against each other:
they are the two layers' balance.  `drive` and `warp` are inside the
sub, `tone` and `rattle` inside the noise; the four envelope times and
`vel` are over both.

Nothing in here is trimmed, so put a meter after it.

## input.level

The sub layer's level in dB, before the envelope.  **-60dB** is off.

`drive` is a gain into the curve and moves the level as much as the
character, so set that first.

## input.noise

The noise layer's level in dB, before the envelope.  **-60dB** is off,
leaving a clean sub.  It ships **5dB** under `level`.

`tone` starts the layer at **3kHz**, so this is how much air the note
has -- above about 3kHz there is nothing else.  Between the series and
there it is `drive`'s harmonics that fill in.

## input.tone

The corner of the noise layer's high-pass, **12dB** an octave; the sub
does not pass through it.

Up leaves the sub's octaves clear and the layer sits as air over the
note.  Down brings it into them as grit.

## input.gate

Two jobs.  It opens the envelope over both layers, and it restarts the
oscillator's phase at 0 -- which with the shipped series' phases lined
up is a zero crossing, so every note climbs from nothing.

## input.vel

Scales the whole voice: **0** takes it to **-60dB** and **1** to
whatever this port is set to, on a straight line in dB and not in level.
At the shipped **0dB**, half velocity measures **-30dB**.

Unwired it holds its own value, so the voice plays at full level.
