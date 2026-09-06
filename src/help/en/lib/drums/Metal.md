What every cymbal in this library is made of: six square waves whose
frequencies are the 808's, picked to sit nowhere near a harmonic series.

That is the whole trick.  Six squares in tune sound like an organ; the same
six at these ratios sound like metal, because nothing in them agrees on a
fundamental and the ear gives up trying to hear a pitch.

It is a source, not an instrument -- no envelope, no velocity, and it runs
continuously while gated.  The Closed Hat, Open Hat, Ride and Crash are this
with a filter and a shape on it, and between them nothing else.

Reach for it directly to build a cymbal the four do not cover.

## input.freq

The first partial, and so all six: the others follow at fixed ratios.
Overrides `tune` when wired.

## input.tune

The first partial, **205Hz** by default -- the 808's own.  The other five are
at **89:60**, **9:5**, **79:31**, **50:19** and **35:9** of it, which is the
measured instrument to within two parts in a thousand.

## input.noise

The balance between the six squares and a white-noise layer, high-passed at
**2kHz** so it sits over them rather than inside their own register.

The squares alone are not a cymbal.  They put their energy at **250-500Hz**
and are already **18dB** down by **8kHz**, so a hat -- which is this behind a
**7kHz** high-pass -- was left with a thin residue of their edges: quiet, and
impulses rather than a wash.  The squares are what make it metal; this is what
makes it audible up where a cymbal lives.

## input.width

Stereo spread on the topmost partial.  Each of the six is offset a little more
than the one below it, so they do not collapse to a point between the
speakers; this moves the widest of them.

## input.gate

Resets every partial's phase, so a struck cymbal starts the same way twice.
The oscillators run whether it is gated or not -- what stops the sound is the
envelope in whatever is using this.

## output.audio

The six summed, unfiltered and unshaped.  Loud and wide-band: put a filter and
an envelope after it, which is what the four cymbals are.
