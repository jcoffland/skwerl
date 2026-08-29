Pitch shift by TD-PSOLA: cut a grain around each pitch pulse and lay the
grains back down at a new spacing.

One voice at a time.  The grains are copies of the waveform, so the
formants stay put -- a voice shifted up is still that voice -- and the
delay is **33ms**, a fraction of what STFTShift and PVDRShift cost.
What it cannot do is polyphony; those two are for that.

It finds the pitch itself; there is nothing to set but `pitch`.

## input.audio

The audio to shift, detected once on the mono sum, both channels on the
same period.

The search is **60Hz** to **600Hz** and is not adjustable.  Only below
about **50Hz** is nothing found and the audio passed rather than
shifted: above **600Hz** a submultiple is always found instead, and the
material goes through the grains anyway.

## input.pitch

Semitones, **-60** to **+60**.  Read sample by sample but acted on once
per grain, at the shifted rate -- a few hundred times a second on a
voice.

Level falls as the shift goes down, about **4dB** an octave and **7dB**
two, and nothing compensates for it.

## output.audio

The shifted audio, **33ms** behind the input at 48kHz, the same at every
setting of `pitch`.

Unpitched audio is not shifted: a consonant or a noise floor runs
through the same grains at ratio 1 and comes out a sample-for-sample
delayed copy, so the boundary between shifted and unshifted is an
overlap-add and not a splice.
