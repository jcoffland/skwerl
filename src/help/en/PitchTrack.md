Pitch detection: what the audio is playing, as a frequency an oscillator
or a filter can follow, with a confidence and a voiced gate beside it.

One pitch at a time.  A chord has no single pitch: what comes back is a
subharmonic below it -- two octaves under the root of a major triad,
confidently -- or nothing at all.  Neither is a note you played.

Set `min` and `max` around the part first.

## input.audio

The audio to read.  Detection runs on the mono sum, one tracker per
voice, so a stereo pair cannot disagree.

## input.min

Lowest pitch searched for.

Tightening this and `max` around the part rules out octave errors: a
detector given the whole range can read a strong harmonic as the note,
and nothing downstream can undo it.

## input.max

Highest pitch searched for.  Set below `min` it is pushed up to **10%**
above it, so the search cannot invert.

## output.audio

The input, sample for sample and undelayed: this sits in line, not on a
split.

## output.freq

The detected pitch in Hz, **0** while unvoiced, so it drives an
oscillator directly.

A new estimate every **256** samples, centred **27ms** behind the audio
at 48kHz; a step to a new note is within **10c** of it in **45ms**.

## output.conf

How periodic the audio was at that pitch, **0** to **1**.

Reads **0** or **0.4** and up, never between: voicing needs **0.65** to
enter and **0.4** to stay.

## output.gate

**1** while a pitch is reported, **0** otherwise, for a gate input.
