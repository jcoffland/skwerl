Pitch shift through a phase vocoder: the synthesis phase advanced only
at the spectral peaks, every other bin rotated rigidly with the peak
nearest it.

This and PVDRShift are for what a single period cannot describe: a
chord, a pad, a whole mix.  Nothing is detected, so nothing has to be
monophonic and nothing passes through unshifted -- the whole spectrum
moves, formants with it.  PSOLAShift is the one that keeps a voice a
voice.

What it costs is time and CPU: **224ms** at 48kHz and more going down,
and the two STFT shifters are the most expensive components in the app.

## input.audio

The audio to shift.  Each channel is analysed and resynthesised on its
own: no shared detection, because there is no detection.

## input.pitch

Semitones, **-60** to **+60**.  Sampled once per **512**-sample hop,
**11ms** at 48kHz, so anything faster arrives as steps.

## output.audio

At `pitch` **0** an exact passthrough, delayed, which is not true of
PVDRShift.

Latency is **224ms** at 48kHz at unity and grows as the shift goes down:
**285ms** an octave, **455ms** two.  A dry path run in parallel has to
be delayed to match, by an amount that changes with `pitch`.
