A bowed string: two delay lines meeting under the bow.  It makes its own tone
-- there is no excitation to patch.  `bow` is the loudness, `force` is the
tone, and a `Body` after it turns a pair of rails into a cello.  `String` is
the sibling for anything picked.

Put an envelope on `bow` and on nothing else.  On `force` the bow keeps
driving the string: the note thins out but never releases, falling 2dB a
second where a `bow` release falls 12.

## input.note

The note to play, on one wire: gate, pitch, velocity and pressure
together.

A single lane will do as well -- a bare gate from a `Button`, a pitch
from a `Freq Knob` -- and then the other three rest at **0**, since one
port takes one source.  `Note Join` is how several are put together.

## input.freq

The round trip, read per sample, so a vibrato moves the string itself, and it
plays what it says.

High notes need a high `bright` -- above about 2kHz they need all of it.

## input.bow

The bow's speed, and so the loudness.  **52dB** across the range at 6dB per
doubling, with the tone unchanged.

Letting it fall to nothing takes the force with it and the note releases, but
a floor under the friction reference leaves a trace of grip: an 8s string
rings out with a 5s tail.

## input.force

The bow's normal force, and the tone control.

Under about **2** the string will not hold Helmholtz motion and the tone is
raw; over about **6** it is a clean sawtooth and more force only digs in.  It
moves the level too, about **32dB** across the range with most of that under
**0.3**.

Past **20** the level collapses 29dB with the tone unchanged, which is where
the range stops.  An envelope does not belong here -- see `bow`.

## input.pos

Where the bow sits, as a share of the round trip.  Real bowing is a tenth to
a sixth from the bridge.

Past the midpoint is NOT a mirror of before it: at **0.9** the second partial
is level with the fundamental.

## input.decay

The string's own decay with the bow off it, as the fundamental's T60 in
seconds.

Under the bow it is the loss the bow has to make up: down low the tone is raw
and the note quieter, and under **0.3s** it stops speaking at all.

## input.bright

The corner of the loss one-pole, in Hz.  **20kHz** is exactly a bypass.

A bow needs its first ten partials undamped, so a corner under about ten
times the fundamental costs the tone its edge as well as its top -- an 880Hz
string at **1kHz** does not speak, where at **12kHz** it does.

## input.noise

Rosin: the bow's grip is not even along the hair, so its speed wanders.
Multiplicative, so it goes quiet with the bow instead of hissing on with it
lifted.

Past **1** the jitter takes the bow speed negative -- a bow scrubbing rather
than drawn, and 15dB quieter at **1**.

## input.symp

What the strings on one bridge take from each other -- a DOUBLE STOP.
Voices are notes, so it only reaches a string that is sounding; strings that
are NOT played are `Open Strings`, after a Voice Sum.

Past **0.05** the neighbour begins taking the note over.  On a lone string it
is a loss and nothing else.

## input.mute

The T60 that replaces `decay` once the gate falls -- the finger coming off,
which is a different thing from the bow leaving the string.

It only acts after a release; with the note held it does nothing at all.

## output.audio

The wave arriving at the bridge, the same in both channels; stereo is a
`Body`'s business or a pan's.

Nothing is normalized: `bow` alone moves this 52dB.
