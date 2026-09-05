Makes anything sing a vowel.  Five resonances from the same table FOF builds
its grains from, laid over whatever comes in -- a saw, a pad, a drum loop, a
whole mix.

Bells in series, so at `depth` **0** it is exactly a bypass and nothing between
the formants is thrown away.  For a voice out of nothing, use FOF instead: it
can shape a grain's onset and its ring, and a filter cannot.

## input.audio
What sings.  Anything with harmonics close enough together for a resonance to
land on: a saw or a pulse works, a sine has nothing to find.

## input.vowel
Sweeps **a** through **e**, **i**, **o** to **u**.  A spline through the five,
so the sound between two of them is a real vowel rather than a crossfade.

## input.register
The voice singing it, **bass** through **tenor**, **countertenor** and **alto**
to **soprano**.  Higher registers put every formant higher and further apart.

## input.shift
Moves all five formants together, in semitones.  A shorter or longer vocal
tract than the register's -- the vowel survives, the head size does not.

## input.bw
How wide each resonance is, as a multiple of the table's.  Narrow is nasal;
wide is open.  Peaks stay where they are, so this widens the skirts and not the
level.

## input.depth
How far F1 is lifted; the rest follow at the table's own levels below it.  At
**0** every band is flat and the whole component is a wire.  Around **18dB** is
where it starts sounding like a voice rather than a filter sweep.

## input.trim
Output level.  A vowel at **30dB** of depth is a boost of that much, so this is
where it comes back.

## input.table
Which set of formants.  **sung** is the measured one; **lama** is the original
Delay Lama's own three, which is a different voice rather than a second opinion
about these vowels (see FOF).

## output.audio
The input with the vowel over it.

## state.response
The five bands summed, one curve per sounding voice.  In the panel:

- **Drag** sideways for `shift`, up for `depth`.
- **Alt-wheel** for `bw`.
- The lines mark where the five formants sit; a flat one is a band the table says is not there.
