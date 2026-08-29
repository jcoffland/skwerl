The oldest reverb here: one delay buffer per channel, read by up to
four taps, in five preset patterns.

**1 MiB** a voice whatever the taps are set to, so the wrong reverb
to leave where the graph is still polyphonic.  Two of the five
patterns do not decay -- see `decay`.

Set `mode` first.  It decides how many taps run and how they cross.

## input.audio

The audio to reverberate, one delay buffer and one feedback path per
channel.

## input.mode

Which tap pattern runs:

- `ambient` -- an early tap and two feeding taps, the widest spread
- `hall` -- two long taps, slightly different in each channel
- `spring` -- two short taps behind a dispersion allpass
- `plate` -- four taps at **0**, **11**, **22** and **33ms**, crossfed **80%**
- `reverse` -- two heads walking backwards, no feedback

`plate`'s first tap is zero length -- a feedback path, not a tap --
so it is the loudest.  Only `ambient` reads `diff`.

`reverse` is the odd one: instead of tapping a tail it plays the last
`size` seconds backwards, so a hit swells up to itself instead of
decaying away from it.  Two heads half a window apart are crossfaded,
which is why it never clicks at the turnaround.  Nothing feeds back,
so `decay` and `damp` do nothing there.

## input.size

Scales the mode's tap times, half of each at the **0.5** it starts
on.  The read heads are slew limited, so it can be swept while
running.

In `reverse` it is the window instead, in seconds: how much is played
backwards, and so how often the swell repeats.  Those heads are not
slewed -- they are being swept on purpose -- so sweeping `size` there
bends the pitch of what is playing.

## input.decay

The feedback on whichever taps the mode gives any, up to **0.99**;
`spring` scales it by **0.8**.

`ambient` at the **0.8** it starts on, and `plate` from **0.5** up,
have a loop gain above 1: they ring on instead of decaying.

## input.pre

Added to every tap's delay, up to **0.2s**: the whole pattern moves
back, rather than a tail pushed out behind an early part.

## input.damp

A one-pole low pass on the summed feedback: every repeat comes back
darker than the last.  Low is dark.

**20kHz**, the top of the range, is not a bypass -- the filter is
still in the loop there.

## input.diff

How much of `ambient`'s feedback crosses into the other channel -- a
ping-pong, not a diffuser.  **0** keeps each channel's repeats in it,
**1** hands them all over; anything correlated comes back up to
**3dB** hotter every pass.

`hall` crosses **0.5**, `spring` **0.1** and `plate` **0.8**, fixed.

## input.mod

Detune on the feeding taps, up to **1.5ms** at **1.2Hz** -- opposite
ways in the two channels, and opposite ways in neighbouring taps, so
what it does is widen and break up the ringing rather than move the
whole tail together.

Read by `ambient`, `hall`, `spring` and `plate`.  Inert in `reverse`,
which has no tail to unstick: modulating a head that is already
sweeping is vibrato on the material.

## input.mix

Wet against dry.  The taps are summed at **0.4** each, with no
normalization for how many the mode runs.

## output.audio

The reverb, `mix` already applied.

The buffer is not cleared when a voice goes idle, so a new note
starts with whatever was left in it -- Freeverb and FDNReverb both
clear.
