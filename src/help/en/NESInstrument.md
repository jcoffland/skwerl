An NES instrument: press a key and its preset sounds on the NES channels it
names, the way an NES game's sound driver plays them.  A preset has a
layer for each of the chip's channels it uses -- two pulses, the triangle,
the noise and the DMC -- each with its own step sequences and its own
effects, and each switched on or off; a lead is one pulse layer, a kick a
triangle and a noise.  The presets are its banks.

The library's NES folder has a preset a file: Skwerl's own, Phillip
Miller's from his Free NES Music Pack, and under Games, each game's
instruments and sound effects, taken from its own sound driver.

The sequences restart on every note and step once a frame, **60.0988**
times a second, as FamiTracker plays them: volume, arpeggio, pitch,
hi-pitch and duty, each with a loop point and a release point.  The key
going up moves every sequence past its release point; a layer whose
volume has none is cut there.  A DMC layer plays one sample instead, on
any note.

The layers sound through the chip's own mixer, so two pulse layers
compress each other and a DMC layer ducks the triangle and noise, as on
the console.  Each note is a chip of its own.

## input.note

Pitch, gate and velocity.  Velocity is FamiTracker's volume column:
it scales each layer's volume, never below **1** while a note sounds.

## input.bank

Picks a preset for each note, **0** to **1** across the banks.  Unwired,
the bank on show plays.

## input.vibrato

Vibrato depth, **0** to **15**, added to every pulse and triangle layer's
own.  On a layer with none it starts one, at speed **6**.

## input.glide

Portamento speed, the period steps a frame a note glides by from the last
one played.  Over a layer's own; **0** leaves the preset's.

## input.tremolo

Tremolo depth, **0** to **15**, added to every pulse and noise layer's
own, as vibrato.

## input.bend

Bends the pulse and triangle layers up to a semitone either way.

## input.filter

`nes` is the console's own output stage: high-pass at **90Hz** and
**440Hz**, low-pass at **14kHz**.  It is why an NES is thin in the bass.
`flat` only takes out the DC the chip's output carries.

## state.play

The preset: a row for each sequence each layer has -- P, T, N for pulse,
triangle and noise -- with the step the last note played lit, and a DMC
layer's sample.  The green line is a loop point, the orange one a
release point.

## output.audio

Mono, on both channels.  One pulse at full volume swings **1** peak to
peak, at the chip's own balance with the rest.  **15** samples late.
