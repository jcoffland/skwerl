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

## part.tool

What the pointer does.  **1**–**5** pick them in the order they are listed, as
the digits do in the curve editor and the piano roll.

- **Select** — marks a range for everything else to act on.
- **Fade** — drag an end for its length, a middle to bend it.
- **Gain** — level.  Drag the wave up or down.
- **Pitch** — semitones.  Drag up or down.  The `algo` setting says how.
- **Stretch** — length.  Drag sideways.

Pitch and Stretch resynthesise, so neither is offered on a clip too long to
hold in memory.


## part.loop

The play region: the stretch of the sample that sounds, and the window a clip
loops on its lane.  Amber, with a flag at each end pointing into the region.

Drag either flag.  On a Sampler it moves that component's `start` and `end`
inputs; on a lane it moves the clip's own region.  Same markers, same gesture,
both.

## tool.snap

Holds the markers to the grid — both pairs.  Off, they land wherever the
pointer does; **hold Alt** to ignore the grid for one drag without turning it
off.

## part.snap

How far apart the grid is, in note values.  It is MUSICAL, at the project
tempo, because a range in a sample is nearly always a range of beats — a loop,
one bar of a break, a single hit out of a row of them — and a marker a few
frames off the beat is a marker in the wrong place.

The scale above the wave counts the same grid, so there is one set of lines and
one set of numbers rather than two that disagree.  Bars are named; a grid too
fine to draw falls back to bars.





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
