The plain one: a delay line read by two heads half a buffer apart,
crossfaded so one is always clear of the seam.

No analysis stage at all -- no pitch detection, no FFT.  Far the cheapest
of the four, the only one an audio-rate modulator reaches, and it never
decides a sound has no pitch.  What it costs is the seam, audible at
every setting that shifts.

PSOLAShift on a voice, STFTShift or PVDRShift on a chord; this where the
artifact is wanted or the CPU is not.

## input.audio

The audio to shift.  Each channel runs its own delay line off the one
`pitch`, so the image holds.

## input.pitch

Semitones, **-60** to **+60**, acted on sample by sample.

The seam is the sound.  A head crosses it **23.4Hz** times how far the
shifted rate has got from the recorded one: **23Hz** an octave up,
**1.4Hz** a semitone from **0**, the slow warble.  A single sine comes
out as two or three lines that far apart, though the interval is right.

## output.audio

The shifted audio, with no fixed latency to compensate: the head sweeps
the whole **85ms** buffer, so a transient arrives at a different delay
every lap.

At `pitch` **0** the head stops on a plain **2048**-sample delay -- an
exact passthrough, but only until the knob has been moved.  After that
both heads stay audible and comb the response at **23.4Hz** intervals,
anywhere from inaudible to a **19dB** null.  Bypass rather than trusting
**0**.
