Reverb by convolution: the audio is run through a recorded impulse
response, so the space is whatever was recorded rather than whatever a
network of delays can be tuned to imitate.

Drop a sample on the plot, or browse for one.  Nothing else is
needed -- an impulse is a recording of a room answering a bang, and
any sample will serve as one, musically or not.

**Nothing is delayed.**  The impulse is cut into partitions of one
block, so the first of them covers the very samples being produced and
this can sit in a dry path.

Cost is the length of the impulse: **6.3%** of a core for **4s** in
stereo at 48k, **13.8%** for **8s**, and double that for the **32ms**
a change takes to crossfade.  Longer than **10s** is cut.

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

Drag across the plot to set this and `end` together.

## input.end

Where the impulse stops.  Shortening it shortens the tail, and
`decay`'s envelope is re-fitted to whatever survives -- so half an
impulse is not the first half of the whole one, it is steeper.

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

Drop a sample here, or use the folder to browse for one.

## output.audio

The reverb, `mix` already applied.

Every setting below the top row rebuilds the impulse, a few
milliseconds of work, and the result is crossfaded in over **32ms** --
so one can be moved while the tail is ringing.  A change arriving
while that fade is running waits for it, which is what keeps a swept
knob to one rebuild per fade instead of one per block.

The impulse is normalized to unit energy, so changing space or
shortening a tail does not change how loud the send is.  Held within
**0.2dB** across the range of `decay`.

A voice that goes idle takes its tail with it, so put this downstream
of wherever the voices are summed if the tail has to outlast the note.
