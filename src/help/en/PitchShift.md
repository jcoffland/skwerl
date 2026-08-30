Move audio up or down in pitch, by one of four engines that do it in
genuinely different ways -- and sound different doing it.

Pick by the material.  `psola` for one voice, where it keeps the formants
where the singer put them and costs almost nothing.  `stft` or `pvdr` for
a chord, a pad or a whole mix, which a single period cannot describe.
`ola` where the artifact is wanted or the CPU is not.

Only the engine selected is ever built, so a component set to `ola`
carries none of the transform state the other two need.

## input.audio

The audio to shift.

`psola` detects once on the mono sum and shifts both channels on the same
period -- per-channel detection would let the sides of a stereo vocal
drift apart.  The other three treat each channel on its own: `ola` runs a
delay line per channel off the one `pitch`, and the STFT pair analyse and
resynthesise separately, each with its own random seed so their noise
floors do not correlate.

## input.pitch

Semitones, **-60** to **+60**.

How often it is acted on is the engine's:

 - `ola` -- sample by sample.  The only mode an audio-rate modulator reaches.
 - `psola` -- once per grain, at the shifted rate, a few hundred times a second on a voice.
 - `stft`, `pvdr` -- once per **512**-sample hop, **11ms** at 48kHz, so anything faster arrives as steps.

Level falls under `psola` as the shift goes down, about **4dB** an octave
and **7dB** two, and nothing compensates for it.

## input.formant

Semitones, **-12** to **+12**, and `psola` alone -- the other three have
no grain to scale, and their envelopes always follow the pitch.  Reached
from the port or the inspector; the face has room for one knob.

The spectral envelope, moved independently of the pitch.  What makes a
voice sound big or small is where its formants sit, so this is the size
of the singer rather than the note being sung: down for a larger chest,
up for a smaller one.

At **0** the formants stay exactly where they were, which is what makes
`psola` sound like the same voice at a new pitch.  Setting this to match
`pitch` instead drags them along and gives the tape-machine sound the
other three engines have no choice about.

Level holds within **1dB** across the range; the window that lays the
grains down is unaffected by what is read through it.

Unpitched audio is never warped -- a consonant or a noise floor runs
through at **0** whatever this says.

## input.mode

Which engine does the work.

 - **OLA** -- a delay line read by two heads half a buffer apart, crossfaded so one is always clear of the seam.  No analysis stage at all: no pitch detection, no FFT, far the cheapest, and it never decides a sound has no pitch.  What it costs is the seam, audible at every setting that shifts.  A head crosses it **23.4Hz** times how far the shifted rate has got from the recorded one -- **23Hz** an octave up, **1.4Hz** a semitone from **0**, the slow warble.  A single sine comes out as two or three lines that far apart, though the interval is right.
 - **PSOLA** -- cut a grain around each pitch pulse and lay the grains back down at a new spacing.  One voice at a time.  The grains are copies of the waveform, so the formants stay put unless `formant` is asked to move them.  The pitch search is **60Hz** to **600Hz** and is not adjustable; only below about **50Hz** is nothing found and the audio passed rather than shifted, since above **600Hz** a submultiple is always found instead.
 - **STFT** -- a phase vocoder, synthesis phase advanced only at the spectral peaks, every other bin rotated rigidly with the peak nearest it.  Nothing is detected, so nothing has to be monophonic and nothing passes through unshifted: the whole spectrum moves, formants with it.
 - **PVDR** -- Phase Vocoder Done Right: the same front end, with the phase integrated across the whole time-frequency plane, loudest bin outwards, rather than locked to the nearest peak.  Nothing here depends on finding a peak to lock to, which recommends it where the spectrum has none.  But **0** is not a bypass and on a held tone **STFT** is cleaner, so not the one to reach for first.

The two STFT modes are the most expensive components in the app.

Switching mode mid-stream leaves the engine that was playing intact, so
its tail runs out rather than splicing -- but the new one starts cold,
and `psola` starts with nothing detected yet.

## output.audio

The shifted audio.  Latency and what **0** means both depend on `mode`:

 - `ola` -- no fixed latency to compensate: the head sweeps the whole **85ms** buffer, so a transient arrives at a different delay every lap.  At `pitch` **0** the head stops on a plain **2048**-sample delay, an exact passthrough -- but only until the knob has been moved.  After that both heads stay audible and comb the response at **23.4Hz** intervals, anywhere from inaudible to a **19dB** null.  Bypass rather than trusting **0**.
 - `psola` -- **33ms** behind the input at 48kHz, the same at every setting.  Unpitched audio is not shifted: a consonant or a noise floor runs through the same grains at ratio 1 and comes out a sample-for-sample delayed copy, so the boundary between shifted and unshifted is an overlap-add and not a splice.
 - `stft` -- **224ms** at 48kHz at unity, growing as the shift goes down: **285ms** an octave, **455ms** two.  At `pitch` **0** an exact passthrough, delayed.
 - `pvdr` -- one **512**-sample hop behind `stft`: **235ms** at unity, **300ms** an octave down, **460ms** two.  **0** is not a passthrough -- the phase is rebuilt at every ratio, unity included, so what comes out correlates anywhere from **0.1** to **0.7** with the input where `stft` correlates **1.00**.

A dry path run in parallel has to be delayed to match, by an amount that
changes with `pitch` in the two STFT modes.
