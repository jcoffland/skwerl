A singing monk, after the plugin of that name.  FOF makes the voice a grain at
a time, an envelope shapes it, and a stereo delay repeats it -- which is where
the name came from.

Wire MIDI In's `freq` and `gate` into it.  The pad sweeps the vowel against the
voice register; `glide` and `vibrato` are what make it sound sung rather than
held.

## state.pad
The vowel against the voice singing it.  Left to right is **a** through **e**,
**i**, **o** to **u**; bottom to top is **bass** up to **soprano**.

- **Drag** anywhere to go there -- the pad is a position, not a nudge.
- **Shift-drag** sets how far a wired signal may take each axis.
- **Double-click** puts both back to their defaults.

## input.vibrato
Depth, in octaves.  It does not reach zero: the original wobbles by a fifth of
a semitone with its vibrato all the way down, and that floor is what keeps a
held note from sounding like a held note.

## input.vibRate
How fast it wobbles.  **6Hz** is the original's.

## input.drift
How far the vibrato rate wanders off that.  The original resampled its rate
every 95ms so the vibrato never sat on a metronome; this is the same thing.
At **0** the wobble is perfectly regular, which sounds synthetic.

## input.glide
Seconds to travel one octave on the way up.  Held notes glide into each other
-- play legato and this is a portamento; release between notes and each one
starts where it means to.

## input.fall
The same, on the way down.

## input.steps
Quantizes the pitch to whole-sample grain periods, as the original did: the
pitch lands on a staircase and the vibrato climbs it in steps.  An artefact,
kept because it is part of the sound.
