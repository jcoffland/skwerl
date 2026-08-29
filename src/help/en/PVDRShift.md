Phase Vocoder Done Right: the same STFT front end as STFTShift, with the
phase integrated across the whole time-frequency plane, loudest bin
outwards, rather than locked to the nearest spectral peak.

Both take polyphony, both move the formants with the pitch, both are
among the most expensive components in the app; PSOLAShift is still the
one for a single voice.

Nothing here depends on finding a peak to lock to, which recommends it
where the spectrum has none.  But it is one hop later
than STFTShift, **0** is not a bypass, and on a held tone STFTShift is
the cleaner -- so not the one to reach for first.

## input.audio

The audio to shift.  Each channel is analysed and resynthesised on its
own, with its own random seed, so their noise floors do not correlate.

## input.pitch

Semitones, **-60** to **+60**.  Sampled once per **512**-sample hop,
**11ms** at 48kHz, so fast modulation arrives as steps.

## output.audio

The shifted audio, one **512**-sample hop behind STFTShift's: **235ms**
at 48kHz at unity, **300ms** an octave down, **460ms** two.

**0** is not a passthrough: the phase is rebuilt at every ratio, unity
included, so what comes out correlates anywhere from **0.1** to **0.7**
with the input where STFTShift correlates **1.00**.  Use STFTShift, or a
bypass, where **0** must be transparent.
