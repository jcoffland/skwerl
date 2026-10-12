Two kinds of digital damage: quantize the sample values (`bits`), and
resample at a lower rate, holding each sample until the next (`freq`).
For lo-fi, for grit under a sampler.

Neither half is filtered, which is what makes the artefacts audible.
Either can be stood down: `freq` at the top holds nothing.

## input.audio

The audio to crush.  Both channels share the quantizer and the hold
clock, so they step together and the image stays put.

## input.bits

The width of a word: **2** to the `bits` steps from -1 to 1, so at **8**
a full-scale signal lands on 257 levels, zero among them.  Fractional
bits are steps of fractional size, so a sweep is continuous.

Nothing is clipped, and the step does not scale to the material, so a
quiet part is crushed harder than a loud one.

## input.freq

The rate the audio is resampled at, **20Hz** to **48kHz**.  At or above
the project's sample rate every sample is taken, and nothing is held.

Need not divide the sample rate: a hold lasts a whole number of samples,
so between those the holds alternate in length, the way a cheap
converter's clock jitters against the audio's.

Unfiltered, so everything above half of it folds back down instead of
being removed, not harmonically related to the note.  That ring is the
sound of this control.

## input.mix

Crushed against dry.  At **50%** what comes out is the input plus half
the error the crusher makes.

Not a crossfade: the dry side is the live input, so below **100%** the
steps stay as sharp and only get quieter.

## state.signal

One cycle of a full-scale cosine at **12Hz**, through the crusher:
`bits` is the height of the steps, `freq` how many of them, `mix` how
far the line is pulled onto them.  Above about **1.5kHz** a step is
narrower than a pixel of the face, and shows only in the panel.

## output.audio

The crushed audio, with `mix` already in it.  No delay once running: the
held value is the most recent one taken.  A fresh instance holds zero
until its first sample, one period of `freq` in.
