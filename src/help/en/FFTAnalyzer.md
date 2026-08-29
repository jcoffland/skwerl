The spectrum of the audio: a curve of what is in it now, over a waterfall of
what was in it.  Reach for it to find what is ringing, what is missing, where
a filter landed.

A 4096-point transform, a new frame every 2048 samples, **20Hz** to **20kHz**
across on a 48kHz device; at 44.1kHz really 18.4Hz to 18.4kHz.

Not for level: a Meter reads the signal's RMS, this reads one bin of a
windowed transform.

## input.audio

The audio to analyse; nothing passes on.

Every sounding voice and both channels are summed to one mono frame first: two
notes a third apart put both spectra on the one curve, and out-of-phase
content cancels.

It is divided by the square root of twice the voice count the domain was
GIVEN, not by how many sound: one note in an 8-voice domain draws **9dB**
lower.

## state.fft

Two panes, the curve above and the waterfall below.  Frequency across,
logarithmic; **-100dB** to **0dB** up.

- The curve is now: purple at the floor through red to orange at the top.
- The waterfall is time down the pane, newest at the top.
- Its colour is level: black at the floor through blue and green to red.
- It holds 256 rows, about **17 seconds**.

A full-scale sine peaks at about **-9dB**: the top of the scale is not where
audio goes.  Each bin is smoothed with a time constant near **260ms**: a
transient reads far lower than it was, and a steady tone takes about a second
to reach its height.  Resolution is **11.7Hz** a bin at 48kHz: the bottom
third of the display is 17 bins over 170 columns.
