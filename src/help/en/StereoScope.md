The two channels plotted against each other, with a correlation meter under
them: how much of the audio is the same on both sides, and what a mono sum
does to it.

For level a Meter, for the waveform an Oscilloscope, for content an Analyzer
-- none of which shows PHASE: which side is louder says nothing about whether
the two agree.

## input.audio

The audio to look at; there is no output.  Only the most recently started
voice reaches either display: one note, not the part.

## state.corr

How alike the two channels are: **-1** at the left, **+1** at the right.

- **+1** -- the channels are identical: mono, at any level
- **0** -- no relationship: wide stereo, or two lots of noise
- **-1** -- one channel is the other inverted
- the dot is green from **0** up, red below it

Below **0** is what cancels when the sides are added: check before trusting a
mix on a phone.

It is the last block a voice was sounding in: with nothing playing the dot
stays where the last note left it.

## state.audio

Left against right, rotated 45 degrees so what the two channels share stands
up vertically.

- a vertical line -- the channels are identical: mono
- a horizontal line -- one is the other inverted
- a round blob -- unrelated channels: wide

A signal panned hard left leans up and to the RIGHT.

The figure fades over a few frames while audio keeps coming; when it stops
the last figure stays.

512 points, **43ms** at 48kHz: every fourth sample, unfiltered, so anything
above 6kHz lands in the wrong place.
