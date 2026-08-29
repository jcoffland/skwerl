Two ladders of how loud the audio is: RMS over one 128-sample block --
**2.7ms** at 48kHz -- released slowly and read about fifteen times a second
(see `state.levels`).

It is an insert, not a tap: with `audio` in and nothing out it never runs and
both ladders stay black.

The scale is amplitude, not dB: a full-scale sine stands at **0.71**, not at
the top.  For the number itself, a Value.

## input.audio

The audio to meter.  Every sounding voice is measured and added -- see
`state.levels`.

## output.audio

The input, sample for sample.  Feed it to whatever the audio was going to
anyway; a Meter whose output goes nowhere never runs.

## state.levels

Two ladders side by side, left then right.  The scale is LINEAR in amplitude:
half height is **-6dB**, a quarter **-12dB**, everything under **-20dB** in
the bottom tenth.

- The bar is lit from the bottom: green through yellow to red at the top.
- A thin line above it marks the peak, of the RMS reading, not of the samples.

The peak holds **0.25s**, then falls at **2.5** of full scale a second: 0.4s
from the top, half that from half way up.

The reading is released -- **250ms** -- and the bar falls no faster than
**0.75** of full scale a second: the rise is honest, the fall is not.

Polyphonically the sum is divided by the square root of the voice count the
domain was GIVEN, not by how many sound: one note in an 8-voice domain reads
**9dB** low.
