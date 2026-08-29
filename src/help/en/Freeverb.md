Freeverb's tank: eight filtered-feedback combs in parallel into four
allpasses in series, one set per channel.  The coloured one of the two
reverbs.

Its `decay` is a feedback amount, not a time, so a tail's length is
`size`'s answer as much as `decay`'s.  Set the two together.

There are no early reflections: nothing arrives for **25.3ms** at
`size` **1**.

## input.audio

The audio to reverberate.  Each channel gets its own tank, where stock
Freeverb sums to mono, so a source's stereo position survives into the
tail.

## input.size

Scales all twelve delay lengths in a tank, to a quarter and to double:
combs **25.3ms** to **36.7ms** at **1**, allpasses **5.1ms** to
**12.6ms**.  It can be swept while it runs.

## input.decay

The feedback of each comb, up to **0.98**.  A coefficient, not a time
-- what it comes out as in seconds is `size`'s half of the answer.

## input.damp

The corner of the low pass in each comb's feedback, so every pass
comes back darker than the last.  **20kHz** is an exact bypass.

## input.diff

The coefficient of the four allpasses the combs feed, up to **0.9**.
They diffuse what the tank emits, not what goes in.

Not flat -- **+14dB** for the four at the default, and at DC a gain of
**9** each at **0.9**, with no DC blocker anywhere.  The bottom is
what moves, not the top.

## input.pre

Delay before the tank, up to **0.2s**.

## input.spread

Added to every delay length in the right-hand tank only, up to **64
samples** -- **1.45ms**.  For a mono source it is the whole stereo
image.

## input.mod

Detune depth on the eight combs, up to **8 samples** each, at rates
that share no small-integer ratio, so the tail spreads without moving.
Unlike FDNReverb's, it keeps running under `freeze`.

## input.width

**1** keeps the two tanks apart, **0** sums them to the middle, to the
bit -- though the dry half of `mix` still carries whatever stereo the
source had.

## input.mix

Wet against dry.  The wet side carries a stock **3x** gain, so this is
not a level trim: the wet level is `decay`'s and, far more, `diff`'s
-- whose last tenth is worth **25dB**.

## input.freeze

Cuts the input and runs every comb at **0.9995**, **-60dB** in
minutes.  `damp` is bypassed while it holds, so a frozen tail does
not go on darkening.

## output.audio

The reverb, `mix` already applied.  A voice that goes idle takes its
tail with it: put this after the voices are summed if the tail has to
outlast the note.
