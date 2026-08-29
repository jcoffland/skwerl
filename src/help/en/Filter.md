Cutoff, resonance and slope, low-pass through bell: a cascade of biquad
sections with a saturator on the end.

The colored one of the pair; Filter SVF is the transparent sibling, for where
the filter should not be heard.  Every type here runs at twice the sample rate
and leaves through a tanh.

Set `type` first: it fixes how many sections run, and whether `res` and `gain`
do anything.

## input.audio

The audio to filter.  Both channels run on one set of coefficients but keep
their own state.

## input.freq

Where the response turns over: the cutoff of a low- or high-pass, the center of
a band-pass, notch or bell, the corner of a shelf.  One filter per voice.

Slew limited, and tightly: **0.05%** a sample, an octave every **29ms** at
48kHz.  Nothing zippers, but a fast filter envelope arrives late and rounded,
and an audio-rate sweep does not arrive at all.

## input.res

Q of a biquad section.

Every section takes the same value and they multiply, so a 24dB low-pass gives
twice the peak in dB a 12dB one does -- until the saturator takes it back; see
`drive`.  A one-pole section has no resonance, so at **6dB** this changes
nothing.

On a shelf it is the slope instead: **1** is as steep as the corner goes
without a bump, below gentler, above steeper with a peak either side.  The top
of the travel is the steepest the `gain` allows, so **10** overshoots the shelf
by **2dB** at **3dB** of gain and by **19dB** at **24dB**.

It also scales what goes in, **1** plus **res/10** per section, so turning it
up drives the saturator harder too.

## input.drive

Gain into the filter -- **0.1** to **50**, or **-20dB** to **+34dB**.

The saturator sits after the filter rather than before it, so what it makes is
not filtered: a driven low-pass still puts harmonics above its own cutoff.  The
resonant peak reaches it hardest, so this and `res` round the peak off rather
than the body.

At **1** it is already in the path: **1.0** in leaves at **0.76**, **2.4dB**
down.

## input.gain

Read by `ls`, `hs` and `bell` only; on every other type it is inert.  On a
shelf it is the plateau; on a bell the height of the peak at `freq`, negative
for a dip.

## input.type

Which response, and how many poles -- one per **6dB** an octave:

- `lp6` `lp12` `lp18` `lp24` -- low-pass
- `hp6` `hp12` `hp18` `hp24` -- high-pass
- `bp12` `bp24` -- band-pass
- `notch` -- a notch at `freq`, two poles
- `ls` `hs` -- low and high shelf; `gain` sets the plateau
- `bell` -- a peak or dip at `freq`; `gain` sets its height

Every section runs at the same cutoff and the same `res`, so slope and resonant
peak grow together.  An odd count spends its last pole on a one-pole section,
which has no resonance.

## output.audio

The filtered audio, decimated back down from the oversampled rate.  Level
follows `drive`, `res` and `type`, none compensated, so trim after this rather
than expect unity.
