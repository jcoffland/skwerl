Half an oscillator: the half that makes the phase.  A frequency in Hz is
integrated into a ramp that runs 0 to 1 once per cycle; a shaper turns it
into a waveform.

There is no sound in this half: a Phase Gen with nothing after it is
silence with a number in it.  The shipped Oscillator is this and a
Waveshaper already wired together.

Wire `note` first: unwired, the ramp stands still.

## input.note

What the ramp runs at, and what restarts it: the pitch lane sets the
frequency and, with `retrig` on, a rising gate restarts the phase and
pulses `reset`.

Wire-only -- unwired it reads **0** and the phase never moves.  A
frequency that is not finite is dropped, so the phase holds rather than
latching a bad number into the bus.

For an LFO, wire a `Freq Knob` straight in: its output says it is a
pitch, so it lands on that lane and the gate never fires, which is
exactly a free-running phase.

Phase 0 is a zero crossing, so a retriggered sine starts near silence.  A
constant **0.25** into Waveshaper's `pm` starts it at the peak.

## input.fm

Added to the pitch before the integration, per sample.  Wire-only, like
`note`; `fmMode` decides what the number means.

Linear, a fixed depth is a fixed number of Hz and moves a low note by a
wider interval than a high one.  Exponential keeps the part in tune.

## input.sync

Restarts the phase on the transport's beat, at the value it holds: **0**
is off and free-running, **1** wraps back to 0.

Above **0** the ramp jumps to this value on every beat and `reset` pulses
-- the sync sound.  There is no note division here; Sync Phase locks to a
note value instead.

## input.stereo

Offsets the two channels' phase in opposite directions, half each way --
the number is the whole L/R difference, in cycles.

**50%** is as wide as it goes: half a cycle, the two channels inverted.
Past **50%** they close again, identical at **100%**.  Negative swaps
which side leads.

## input.fmMode

What `fm` means.  **0** adds it to `freq` in Hz.  **1** multiplies `freq`
by two to its power, so **1** on the `fm` signal is an octave up.

It crossfades rather than switches: **0.5** is the average of the two.

## input.retrig

Restarts the phase on every rising gate, so each note starts at phase 0
-- the same attack every time.  Off, the default, the phase free-runs
across notes and each one starts wherever the ramp happens to be.

## output.phase

The ramp: 0 to 1 once per cycle, one per voice and one per channel.  Meant
for a shaper -- Waveshaper, Wavetable, Harmonics -- and not audio.

## output.reset

One sample at **1** whenever the phase restarts, from a gate edge with
`retrig` on or a tempo sync, **0** the rest of the time.

A restart is invisible in the phase itself -- 0.9 to 0.0 reads like any
other step -- so wire this to Wavetable's `gate` and its unison stack
re-aligns with the note.
