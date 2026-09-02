A clip, and what is done to it.  The tools on the left of the second run are
NON-DESTRUCTIVE -- a fade, a gain, a pitch, a stretch are settings on the clip
and can be put back to nothing at any time.  The commands to the right of them
rewrite the audio.

- **Drag** the wave to select a range, its ends to move them.
- **Drag** with a tool armed to set that tool's value.
- **Ctrl-wheel** zooms, **middle-drag** pans.

## tool.play

Plays from the playhead, or stops.

## tool.loop

Repeats what is playing.

## tool.only

Plays the selection alone rather than the whole clip.

## tool.select

Marks a range for everything else to act on.  With nothing marked, a command
acts on the whole clip.

## tool.fade

The fades at either end.  Drag an end for its length, and the middle of a fade
to bend its curve.

## tool.gain

Level.  Drag the wave up or down.

## tool.pitch

Pitch, in semitones.  Drag the wave up or down.  How it is worked out is the
`algo` setting.

## tool.stretch

Length.  Drag the wave sideways.

## part.algo

How a pitch or a stretch is worked out:

- **Resample** — replays at another rate, so pitch and length move together.
- **Vocoder (IPL)** — phase vocoder, locked per identity peak.
- **Vocoder (PVDR)** — phase vocoder, phase-locked by region.

Resampling is exact rather than resynthesised, so a clip that has not been
asked for anything clever comes back as itself.

## tool.del

Removes the selection, closing the gap.

## tool.trim

Throws away everything outside the selection.

## tool.silence

Zeroes the selection, keeping its length.

## tool.reverse

Plays the selection backwards.

## tool.invert

Flips the phase of the selection.  Inaudible on its own; it matters against
another copy of the same material.

## tool.normalize

Brings the selection's peak up to full scale.

## tool.reset

Puts the fades, gain, pitch and stretch back to nothing.  The audio itself is
untouched -- what goes is the settings over it.

## tool.select-all

Puts the markers back around the whole clip.

## tool.layout

Channels stacked, or drawn over each other.

## tool.measure

Reports the level and the root key of what is selected.

## part.info

What is selected, in time and in samples -- or what a job that is running has
got to.
