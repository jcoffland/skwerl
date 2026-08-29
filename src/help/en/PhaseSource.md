A phase ramp: a frequency in, a **0** to **1** ramp out, wrapping once
a cycle.  One ramp per voice.

What a Waveshaper reads, and what anything else that wants a position
in a cycle rather than a waveform reads.  Phase Gen is the fuller
version -- gate reset, tempo sync, FM, a stereo offset -- so use that
to build an oscillator and this where a bare ramp will do.

## input.freq

Hz.  **440Hz** wraps 440 times a second, and a negative value runs the
ramp backwards.

The port carries no value of its own, only the wire: unconnected, the
output is **0** and stays there.

## output.phase

**0** to **1**, wrapping, and mono where a Phase Gen's is a stereo
pair -- a Waveshaper fed from here gets the same ramp in both
channels.

Nothing restarts it.  There is no gate on this component, so a note
starts wherever the ramp had got to.
