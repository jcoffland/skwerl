Eight one-pole allpasses in series, swept by an LFO and crossfaded
with the dry.  What the crossfade makes is four notches; the LFO
moves them.

`mix` is what makes them exist: the chain and the dry cancelling.

## input.audio

The audio to phase.

## input.freq

The allpass corner, **20Hz** to **20kHz**: where the notch group
sits.  `freq` itself is not one of the notches -- they straddle it.

Moving it transposes the group, though the top notch compresses a
little as `freq` climbs.  Smoothed over **10ms**, so it can be swept;
one filter per voice.

## input.feedback

How much of the chain's output goes back to its input, **0** to
**0.99**.

A resonant gain and not a blend: it sharpens the peaks between the
notches, **+3.8dB** above the input at **0.5** with `mix` where it
starts and **+33dB** at the top.  Nothing trims it.

## input.rate

The LFO's speed, **0.01Hz** to **20kHz**, a sine stepped once a
sample.

One free-running phase per voice, never reset, so a note does not
start the sweep anywhere in particular.  Both channels share it.

## input.depth

How far the LFO moves `freq`, in octaves: **2 x depth** up and down,
so **1** is two octaves either way and **0** stands still.

The travel clamps rather than folds back, so `freq` at **20Hz** with
full depth reaches only **16Hz** and the sweep is lopsided there.

## input.mix

The chain against the dry.  **0** is an exact bypass.

How deep the notches go is how equal the two sides are: deepest at
**0.5** with `feedback` at **0**, higher as feedback puts gain in the
chain.  At **1** there is no cancellation left, only the chain's own
resonance.

## output.audio

The mix.  Level follows `feedback`, uncompensated.
