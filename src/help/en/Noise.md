A noise generator: white, and five filtered colours of it.

Its own stream per voice and per channel, so a chord is that many
different noises rather than copies of one.  The streams start somewhere
new each session: a patch does not make the same noise twice.

Nothing is level matched or limited: `type` moves the output by as much
as **16dB** and every colour but `white` runs past full scale.  Set it
first, trim after.

## input.type

Which colour.  The slope over **1kHz** to **10kHz**, and the RMS against
`white`:

- `white` -- flat.  Uniform **-1** to **1**, RMS **0.577**
- `pink` -- **-3.0dB** an octave, **-2.4dB**
- `red` -- **-5.8dB** an octave, **+3.0dB**
- `blue` -- **+5.8dB** an octave, **+3.0dB**
- `violet` -- **+11.6dB** an octave, **+13.8dB**
- `grey` -- a **6dB** dip across **1-6kHz**, rising at the top, **+1.5dB**

`pink` and `red` carry heavy sub-audio energy: a DC offset that wanders
rather than one that can be trimmed.

## input.stereo

On, each channel is its own stream, genuinely wide: correlation under
**0.005** over ten seconds.  Off, the right channel copies the left and
the output settles to mono.

## output.audio

Stereo audio.  No level control of its own, and no colour normalized.
