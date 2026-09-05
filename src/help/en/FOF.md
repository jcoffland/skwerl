A singing voice, built a cycle at a time.  Every wrap of the phase strikes a
grain -- five formant resonances under a short window -- and the grains overlap
into a vowel.  Wire a Phase Gen into `phase`; the pitch is that oscillator's.

`vowel` and `register` are the whole sound.  `grain` and `rise` are the reason
this is not a Formant filter fed a pulse train: a filter cannot shorten its
own ring or soften its own onset.

## input.phase
The stereo phase bus, from a Phase Gen or a Sync Phase.  One grain a cycle, so
this is what sets the pitch -- there is no `freq` here.

## input.vowel
Sweeps **a** through **e**, **i**, **o** to **u**.  A spline through the five,
so the sound between two of them is a real vowel rather than a crossfade.

## input.register
The voice singing it, **bass** through **tenor**, **countertenor** and **alto**
to **soprano**.  Higher registers put every formant higher and further apart.

On the **lama** table there are no voice types: it scales every formant together
instead, from **0.75x** to **1.25x** -- a head size rather than a singer.

## input.shift
Moves all five formants together, in semitones.  A shorter or longer vocal
tract than the register's -- the vowel survives, the head size does not.

## input.bw
How wide each resonance is, as a multiple of the table's.  Narrow is nasal and
rings on, standing proud of the valleys either side of it; wide is open and
breathy, and fills them in.

It holds its loudness across the travel, so it changes the vowel's shape and
not its level.

## input.breath
Aspiration, struck with every grain: two partials at **3.8kHz** and **5kHz**.

Not noise.  They are identical every cycle, so all of their energy lands on
harmonics of the pitch and the result rings rather than hisses -- which is the
rattle the original is after, and what it sits on.

## input.grain
How long a grain lasts.  A grain cut off before its lowest formant has rung out
is a WIDER formant, so short is dry and blurred and long is wet and sharp.
Above the pitch period the grains stop overlapping and it turns to a pulse
train.

## input.attack
How long a grain takes to rise, **0** to **10ms**.  At **0** every cycle starts
with a click, and the voice is bright and buzzy; **1.8ms** takes some 30dB off
everything above 9kHz.  This is the softest control here and the one worth
moving first.

## input.table
Which set of formants.

- **sung** -- the measured one: five formants, five voice types, real vowels.
- **lama** -- the original Delay Lama's own three.

`lama` is a different voice rather than a second opinion about the same vowels:
what it calls `a` is a dark /u/ and what it calls `i` is an /a/, and that
mislabelling is much of why it sounds like a monk.  It has no voice types
either, so `register` scales the whole set instead of choosing a singer.

## input.steps
Quantizes the grain period to whole samples, which is what the original did.
Pitch then lands on a staircase and a vibrato climbs it in steps.  Off by
default -- it is an artefact, kept because it is part of the sound.

## output.audio
The voice.  Its level does not move with pitch: grains overlap deeper as the
pitch rises, and that is compensated.

## state.wave
One grain, per sounding voice.  What the window and the five resonances came to
-- the shape being overlap-added, not the output.
