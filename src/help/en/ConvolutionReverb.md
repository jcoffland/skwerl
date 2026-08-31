Reverb by convolution: the audio is run through a recorded impulse
response, so the space is whatever was recorded rather than whatever a
network of delays can be tuned to imitate.

Drop a sample on the plot, or browse for one.  Nothing else is
needed -- an impulse is a recording of a room answering a bang, and
any sample will serve as one, musically or not.

**Nothing is delayed.**  The impulse is cut into partitions, the first
of them one block long, so it covers the very samples being produced
and this can sit in a dry path.

Those partitions double in length as they go back into the tail, where
there is slack to compute them in, which is what keeps the cost nearly
flat in the length of the reverb: **0.77%** of a core for **4s** in
stereo at 48k, **0.88%** for **8s**.  Longer than **10s** is cut.

**With nothing going in it costs nothing** -- about **0.005%**.  Once
the input has been silent for the length of the impulse there is
provably no tail left, so it stops until something arrives.

Every voice carries its own tail, and its own copy of the impulse:
sixteen of them cost sixteen times this.  Put it downstream of a Voice
Sum unless each note really is meant to have a room of its own.

## input.audio

The audio to reverberate.  A mono impulse is used for both channels; a
stereo one drives each channel with its own.

## input.mix

Wet against dry.  At **0** the dry signal passes untouched, sample for
sample.

## input.pre

Delay before the reverb, up to **0.5s**.  The dry signal does not
move, so this is the gap between the source and the space answering
it.

**0** is a bypass rather than a shortest delay: a delay line cannot
read closer than **3 samples** to its own write head, and routing
through one at zero would put the wet path **3 samples** behind the
dry and notch the pair at **8kHz**.  The step that buys sits at the
very bottom of the control and is **62us** wide.

## input.width

**1** keeps the two channels apart, **0** sums them to the middle.

## input.start

Where the impulse is taken from, as a fraction of the file.  Trimming
the head off is how a recording with its own pre-delay baked in is
brought forward.

**No knob.**  Open the panel and mark the region out across the plot,
which sets this and `end` together and is the only place with room to
put an edge.  There is still a port: wired, it rebuilds the impulse
whenever it moves, at most once per crossfade.

## input.end

Where the impulse stops.  Shortening it shortens the tail, and
`decay`'s envelope is re-fitted to whatever survives -- so half an
impulse is not the first half of the whole one, it is steeper.

Marked out with `start`, and a port for the same reason.

## input.stretch

Resamples the impulse: **2** makes the space twice the size and the
tail twice as long, **0.25** shrinks it to a quarter.

The pitch of the tail goes with it, which is the difference between
this and a room that is genuinely larger.

## input.decay

Where the impulse is faded to **-60dB**, as a fraction of its own
length.  **1** puts that at the end, which for a real recording is
about where it already was; **0.05** cuts a hall down to a gate.

## input.reverse

Turns the impulse around, after `decay` has shaped it -- so the tail
swells into the hit instead of decaying away from it.

## state.waveform

The impulse as it is being used, after trimming, stretching, the decay
envelope and any reversal.  Drawn against its own peak, so a tail that
decays to nothing is still visible.

Drop a sample here, or use the folder to browse for one.  Clicking it
opens the panel, which is where the impulse is big enough to trim: the
region there is `start` and `end`, and either edge drags on its own.

## output.audio

The reverb, `mix` already applied.

Every setting except `mix`, `pre` and `width` rebuilds the impulse,
**1-2ms** of work, and it is changed over while the tail is ringing.
Each group of partitions swaps at a seam of its own and ramps across
it, so the change reaches the early reflections within **2.7ms** and
the late tail up to **250ms** later -- in the order a room would.

A change arriving before the last of them has swapped waits, which is
what keeps a swept control to about **12** rebuilds a second instead
of one per block.  That is also the ceiling on what wiring `start` or
`end` costs: roughly **1.3%** of a core on top of the reverb itself.

The impulse is normalized to unit energy, so changing space or
shortening a tail does not change how loud the send is.  Held within
**0.2dB** across the range of `decay`.

A voice that goes idle takes its tail with it, so put this downstream
of wherever the voices are summed if the tail has to outlast the note.
