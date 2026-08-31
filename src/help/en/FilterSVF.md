Cutoff, resonance and slope, low-pass through bell: a state-variable filter
that stays out of the way.

The transparent one of the pair; Filter is the colored sibling.  Nothing here
saturates at all -- this filter is linear throughout, and Filter's `drive` is a
pre-gain into its cascade, which is why that one is never transparent.  Put a
Shaper after this for saturation.  The cutoff is smoothed rather than slew
limited, so a fast envelope arrives with its shape.

Set `type` first: it fixes how many sections run, and whether `res` and `gain`
do anything.

## input.audio

The audio to filter.  Both channels run on one set of coefficients but keep
their own state.

## input.freq

Where the response turns over: the cutoff of a low- or high-pass, the center of
a band-pass, notch or bell, the corner of a shelf.  One filter per voice.

Smoothed rather than slew limited: modulation up to **100Hz** arrives
essentially untouched, **300Hz** is **-1.2dB** and 28 degrees late.

## input.res

On a low- or high-pass it multiplies the Butterworth Q of one section: **2**
puts **+3dB** at `freq`, **10** puts **+17dB**, the same at every slope.  Below
**1** the corner droops: **0.1** is **-23dB** there.  `lp6` and `hp6` have no
Q, so this does nothing on them.

On a band-pass, notch or bell it IS that section's Q; a band-pass is unity at
`freq`, so there it is width alone.

On a shelf it is the corner's slope.  **1** is as steep as it goes without a
bump; above that a peak grows either side of `freq`, and the top of the travel
is the steepest the `gain` allows -- **2dB** of overshoot at **3dB** of gain,
**19dB** at **24dB**, cut or boost alike.

## input.gain

Read by `ls`, `hs` and `bell` only; on every other type it is inert.  On a
shelf it is the plateau; on a bell the height of the peak at `freq`, negative
for a dip.

This is a filter parameter and not a level -- it is `trim` that sets the output.

## input.trim

The output level, **-24dB** to **+34dB**, after the filter and read by every
type.  Exactly transparent at **0dB**, where it is skipped rather than computed.

This was `drive` in earlier versions, where the same gain fed a waveshaper
after the filter.  A project holding one opens with the gain it had, in dB, and
no saturation; put a Shaper after the filter to get that back.

## input.type

Which response, and how many poles -- one per **6dB** an octave:

- `lp6` `lp12` `lp18` `lp24` -- low-pass
- `hp6` `hp12` `hp18` `hp24` -- high-pass
- `bp` -- band-pass, two poles
- `notch` -- a notch at `freq`, two poles
- `ls` `hs` -- low and high shelf; `gain` sets the plateau
- `bell` -- a peak or dip at `freq`; `gain` sets its height

The low- and high-passes are a Butterworth cascade: each 2-pole section takes
its OWN Q, so the corner stays at **-3dB** whichever slope is picked.  Filter
puts the same Q on every section instead, so its corner moves with the slope.

## output.audio

The filtered audio.  A Butterworth passband is unity, times `trim`.

## state.response

The magnitude response of the settings the DSP is running: **20Hz** to
**20kHz** across, **-42dB** to **+18dB** up.  Drawn on the prewarped frequency
axis the filter itself is built on, so it is the response that is running and
not an analog approximation of it.

One curve per distinct set of voice parameters -- an unmodulated poly patch is
one curve, not sixteen -- newest on top, with an amber line at its `freq`
unless it is a `bell` at `gain` **0**.

`trim` is not in it: it is a level, and this is a response.
