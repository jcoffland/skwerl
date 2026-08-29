Two kinds of digital damage: quantize the sample values (`bits`), and
hold each sample for several sample periods (`rate`).  For lo-fi, for
grit under a sampler.

Neither half is filtered, which is what makes the artefacts audible.
Either can be stood down: `rate` at **1** holds nothing.

## input.audio

The audio to crush.  Both channels share the quantizer and the hold
timer, so they step together and the image stays put.

## input.bits

The size of the quantizer step: **1** over 2 to the `bits`, in signal
units.

Steps per unit, not the width of a word: at **8** a full-scale signal
lands on 513 levels.  Nothing is clipped, and the step does not scale to
the material, so a quiet part is crushed harder than a loud one.

## input.rate

How many samples each held value lasts, **1** to **1024**: the sample
rate divided by this, **46.9Hz** at the top at 48kHz.

Unfiltered, so everything above half the reduced rate folds back down
instead of being removed, not harmonically related to the note.  That
ring is the sound of this control.

## input.mix

Crushed against dry.  At **50%** what comes out is the input plus half
the error the crusher makes.

Not a crossfade: the dry side is the live input, so below **100%** the
steps stay as sharp and only get quieter.

## output.audio

The crushed audio, with `mix` already in it.  No delay once running: the
held value is the most recent one taken.  A fresh instance holds zero
until its first sample, `rate` samples in.
