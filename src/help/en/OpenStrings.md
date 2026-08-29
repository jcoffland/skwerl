The strings nobody is playing.  Four or six undamped loops that hear
everything the bridge does: any note sharing a partial with one rings it, and
the halo comes back at their own pitches.

A `symp` couples between voices, and a voice only exists while a note does;
these strings ring whether or not anything is playing.

Put it AFTER a Voice Sum: a per-voice copy multiplies the halo by the
polyphony, and inside a voice the tail is cut when the note is taken.

Set `set` first.  It decides which notes get a halo and which get nothing.

## input.audio

What drives the strings; it passes through untouched with the halo on top.
Summed to mono.

## input.set

Which instrument's open strings, low to high:

- `cello` -- C2 G2 D3 A3
- `violin` -- G3 D4 A4 E5
- `viola` -- C3 G3 D4 A4
- `bass` -- E1 A1 D2 G2
- `guitar` -- E2 A2 D3 G3 B3 E4

Any note sharing a PARTIAL with these answers, not only the notes
themselves -- D4 is twice open D3.  A set sharing nothing with the part does
nothing.

## input.tune

Semitones, moving every string in the set together: a scordatura, or a
transpose so a set can follow a part in another key.

Sharing a partial is exact, so this is the sharpest control here.

## input.couple

How much of what passes through reaches the strings.

Set it on SUSTAINED material, not on one note: a resonator bank accumulates,
so a tasteful shimmer on a burst is a second instrument on a held chord --
over 20 bars of a cello part **0.045** put the halo **7dB** over the mix.  The
useful part of this control is the bottom, where the default sits.

## input.decay

The strings' T60 in seconds.  Nothing is stopping them, so the default sits
longer than a played string's.

It sets the level as well as the length -- a resonator that rings longer
builds further -- so set `couple` and this one together.

## input.bright

The corner of the strings' loss one-pole, in Hz.  **20kHz** is exactly a
bypass.

Near a string's fundamental the filter's loss is most of the round trip, so
the bottom of this range shortens the halo as much as it dulls it.

## output.audio

The input with the halo on top.  There is no wet/dry -- `couple` is how hard
the strings are driven -- and the halo is at the STRINGS' pitches, not the
note's.
