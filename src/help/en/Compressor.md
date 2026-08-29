Measures how loud the audio is and turns it down by more the further that
level is above `thresh`.

`thresh` and `ratio` decide how much is taken away, `attack` and `release`
decide whether the gain moves with the transient or with the bar, and those
four are what it sounds like.  The rest chooses what the detector reads.

Set `thresh` first.  It is where reduction starts, where `knee` is centred, and
where the detector switches between attack and release timing.

## input.audio

The audio to compress, and -- unless `side` is wired or `feedback` is on -- the
signal whose level is measured.

## input.side

An external detector.  Wired, it replaces the audio's own level entirely and
overrides `feedback`: the reduction is worked out from this and applied to
`audio`, which is how one part ducks another.

It gets the same lookahead the internal detector does.  `midSide` encodes it
too, so under M/S the detector's two channels are the sidechain's mid and side.

## input.thresh

Where reduction starts.  `knee` is centred on it, half its width either side.

The detector's timing turns here rather than at the envelope's own peak: above
`thresh` the envelope moves at `attack` speed in both directions, and only once
the signal has fallen **2dB** below does `hold`, and then `release`, take over.

Detection tops out at **0dB**, so material driven past full scale reads as full
scale and the reduction stops growing with it.

## input.ratio

How much of everything above `thresh` is taken away: at **4**, three quarters
of every dB over it.  At **1** the detector still runs but the gain it arrives
at is 0dB.

## input.attack

How fast the envelope rises onto a level above `thresh`.

It is a filter corner rather than a ramp time -- the pole sits at one over
this, in Hz -- so a slow enough setting follows the waveform instead of the
level: a **25ms** attack is a 40Hz corner, and against a 46Hz bass it took
5-6dB out of 63-125Hz.

Above `thresh` it governs the fall as well, so past a peak the envelope comes
back down at attack speed until the signal drops under the threshold.

## input.hold

How long the reduction is frozen before `release` starts.

The timer restarts on every sample above `thresh` -- or within **2dB** under
it, coming down -- so what it measures is the time since the last of those.  It
carries the reduction across the gaps in a part.

## input.release

How fast the envelope falls once `hold` has run out.  A corner at one over this
in Hz, as `attack` is, not a ramp.  `auto` scales it.

## input.knee

The width of the soft corner around `thresh`: half above, half below.

At **0** the corner is hard.  Wide, reduction begins half this many dB below
the threshold, which is the difference between a compressor that engages and
one that is always slightly working.

## input.look

Delays the audio while the detector reads ahead of it, so the gain is already
down when the transient arrives.  It is the component's latency.

This is how to catch what no attack time can: at a **4ms** attack a 0.5ms pick
transient went by untouched.

A feedforward detector gets the advance, the internal one or a wired `side`
alike.  With `feedback` on the detector is behind the audio by definition, so
this becomes a plain delay.

## input.makeup

Gain added to the compressed path, after the reduction and before `mix`, so
below **1** it lifts only the wet half.  Nothing applies it for you.

With `feedback` on it is inside the loop, and every dB of it lowers the
effective threshold by a dB.

## input.mix

Compressed against dry.  Below **1** the uncompressed audio is mixed back in,
which is parallel compression: a heavy setting used a little, keeping the
transient the compressor just took off.

The dry side is taken after the `look` delay, so the two halves stay phase
aligned.

## input.midSide

Encodes the input to mid and side, compresses those as the two channels, and
decodes on the way out.  Everything channel-shaped follows: `link`, a wired
`side`, and both traces in the display.

## input.link

One envelope for both channels rather than one each, so the same gain lands on
both and compression cannot move the image.

The linked detector is the mono sum, taken before rectification -- so something
panned hard to one side reads 6dB down, and anything out of phase cancels
instead of adding.  Under `midSide` the mid channel already is that sum, and it
is what the detector reads.

## input.feedback

Takes the detector from the compressor's own compressed signal, one sample
back, instead of from its input.  It reads the wet path, before `mix`.

The loop softens the ratio: a dB in moves the output by 1 over 2 - 1/`ratio`,
so **4** behaves like 1.75:1 and no setting reaches past 2:1.  `makeup` is
inside the loop too.  Nothing can be seen before it has been through, so `look`
buys nothing here, and a wired `side` overrides this entirely.

## input.auto

Scales `release` by how peaky the detector is, clamped between half and twice.
Transient material releases up to twice as fast as `release` says, sustained
material up to twice as slow.

A sine sits at the slow end whatever it is doing.

## output.audio

The compressed audio, with `makeup` and `mix` in it, delayed by `look`.

## state.vis

The transfer curve with the levels running over it.  Both axes are dB, **-60**
at the left and the bottom, **0** at the right and the top.

- White curve: out against in, leaving the diagonal where reduction starts.
- Amber fill is the input level, the green line the output; now is the right.
- The red dot stands at `thresh`, dropped by the reduction, `makeup` included.

The dot's distance below the diagonal IS the gain reduction.

Unlinked, the history splits into two half-height panes with a dot each.
Polyphonically it shows the voice that started most recently.
