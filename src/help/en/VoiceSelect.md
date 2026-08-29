Passes one voice of its input and silences the rest.

A solo, not a collapse: the domain stays as wide as it was and
everything downstream still runs once per voice.  Reach for it to hear
one copy of a stack on its own, or one note out of a chord.  A Voice Sum
after it is what makes the patch mono.

## input.audio

The audio to solo.

## input.voice

Which voice survives, by index, **0** to **32**, wrapping round past the
number of slots the domain has -- so a domain wider than that cannot
reach its upper slots.

The number is a SLOT, not the nth note held: a note takes whichever slot
was free when it arrived.  A 4-voice source is slots **0** to **7**:
four notes can be held at once, and the other four are where they go on
ringing after the key is let go, so all eight can be sounding at once.

In a stack, voice v is copy `v % stack` of note `v / stack`: stepping by
**4** on a Stack of **4** walks the same copy across the notes.

Read from the first voice only: a per-voice signal wired here still
picks one voice for all.

## output.audio

The selected voice's audio, and silence in every other voice.
