Multiplies the audio by `carrier`, sample by sample and channel
against matching channel, and crossfades the product against the dry
with `mix`.

`carrier` has to be wired.  It is an audio input with no value of
its own, so unwired it reads **0** -- and at the default `mix` of
**1** that makes the output silence.  It is the first thing to check
when this goes quiet.

There is no oscillator in here and no frequency control.  What the
audio is multiplied by is whatever is patched in, at whatever pitch
that thing happens to be.

## input.audio

The audio to modulate.  Each channel is multiplied by the carrier's
own matching channel, so a stereo carrier modulates the two sides
separately.

## input.carrier

What the audio is multiplied by.

A sine here is ring modulation in the strict sense: both inputs
disappear and only their sum and difference are left.  Measured,
**440Hz** against a **100Hz** carrier came out as **340Hz** and
**540Hz** at **-6dB** each, and nothing measurable at **440Hz** or
**100Hz** at all.

Level is the plain product and nothing normalizes it.  A carrier
peaking at **1** leaves the audio's peak where it was; one peaking
at **4** multiplies by four.  A carrier sitting at a constant **1**
is a passthrough, and `mix` then has nothing to fade between.

## input.mix

The product against the dry.  **1**, the default, is the product
alone; **0** is an exact bypass.

A plain crossfade, so what comes back below **1** is the input
itself -- which is how the original note survives a modulation that
would otherwise replace it with its own sidebands.

## output.audio

`audio` times `carrier`, crossfaded with `audio` by `mix`.
