One Schroeder allpass: a delay whose magnitude response is flat, so
it smears an impulse into a burst without colouring it.

Diffusion is what it is for: a few in a chain spread transients and
leave the spectrum untouched -- FDNReverb's input stage.  On its own
it is a building block, not an effect.

Leave `mix` at **1** unless a comb is wanted -- it is the one control
here that colours anything.

## input.audio

The audio.  Each channel has its own line, both on the same settings.

## input.time

The delay inside the allpass, **0.1** to **200ms**.

A chain wants times that share no common factor, or the chain's own
periodicity comes back as a pitch.

Slew limited, so it can be swept while it runs.

## input.feed

The allpass coefficient, **-0.9** to **0.9**: how much goes round the
delay again rather than straight out.  Near **0** it is close to a
plain delay; near either end the smear runs longest.

Whatever it says, at `mix` **1** it cannot change the magnitude
response -- only where in time the energy lands.

## input.mix

Allpass against dry.  At **1**, where it starts, the response is
flat.

Below that a dry copy is summed back, and a signal summed with a
phase-shifted copy of itself is a comb: at **0.5**, `time` **5ms**,
`feed` **0.7**, nulls at **100**, **300** and **500Hz**, unity at
**200**, **400** and **600Hz**, **15dB** down between.

## output.audio

The allpass, `mix` already applied.  At **1** it is the input with
its phase rearranged: the energy is untouched, the peak is not.
