A magnetic pickup, which is most of what makes an electric guitar sound like
one: where the coil sits along the string is a comb, how wide it is takes the
top off, a coil senses flux CHANGING so it differentiates, and its inductance
against the cable capacitance is a resonance at 2-5kHz.

All feedforward, so it works on anything, not only a `String`.  An acoustic
instrument has a `Body` instead.

Wire `freq` first.  The comb is placed from it, and unwired it holds at
**110Hz** whatever is played.

## input.audio

The string, or anything else.  Each channel gets its own comb and filters.

## input.freq

The note the comb is measured against; wire it to whatever drives the string's
own `freq`.  Read per sample, so the comb follows a bend.

Unwired, every note gets the same nulls at the same frequencies -- a fixed
filter, not a pickup.

## input.pos

Where the coil sits, as a fraction of a period.  A comb: it nulls every
1/`pos`'th partial -- at **0.25**, the fourth and every fourth -- and that is
the difference between a neck and a bridge pickup.

## input.coil

How wide a span of string the coil averages: a one-pole from **18kHz** at
**0** down to **400Hz** at **1**.

A top control and only a top control.  Across the knob it takes 23dB off 6kHz
and leaves 300Hz within 2dB.

## input.tone

The coil's own resonance -- its inductance against the cable capacitance and
the tone pot.  **2-5kHz** is where a real one sits, and it is the most
recognizable thing about the sound.

## input.res

The resonance's Q.  It boosts and nothing takes that back out: the level at
`tone` moves **40dB** from **0.4** to **40**, so trim after it.

In a feedback patch it is not a tone control but a second oscillator bidding
for the loop gain, and it wins unless something downstream falls faster.

## input.drive

The field falls off with distance, so the same displacement gives more output
toward the pole than away from it -- asymmetric, and where a hard-picked
note's even harmonics come from.

It is a ratio, so its effect is linear in how hot the input is: on a 500Hz
sine, **0.25** to **1** is worth 0.9% to 14.6% of second harmonic at an input
of **0.02** and 4.6% to 64.6% at **0.1**.  The knob is scaled for a tenth of
full scale, which is what a `String` delivers; hotter and the wave flat-tops,
throwing the even harmonics away again.

**If it is still too subtle, put gain BEFORE the pickup**, the same thing as
hitting the string harder.  Heavy distortion is an amplifier -- a `Shaper`
downstream.

## output.audio

Nothing here is normalized and nothing is unity: at the defaults a 110Hz
string's fundamental comes out **30dB** down and 3kHz **16dB** up.  Flattening
that would make a pickup sound like a microphone.

Expect to trim after this, and to re-trim when `res`, `coil` or `tone` move.
