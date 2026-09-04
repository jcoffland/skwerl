A delay of one period fed back on itself, with a low pass in the
loop: a resonator, tuned by `freq`.  Half of what a Schroeder reverb
tank is made of, and on its own one comb, not a tail.

`feed` is a resonant gain and not a blend: the top of its range is
**40dB**.

## input.audio

The audio.  Each channel has its own delay line on the same settings,
so a mono source stays mono.

## input.freq

Where the teeth of the comb sit: this and every multiple of it with
`feed` positive, odd multiples of *half* of it with `feed` negative.

The delay under it is read at a fractional position, so the tuning
is exact wherever it is put and a sweep glides -- the read head
slews over about **20ms** -- rather than stepping between whole
samples.

Two edges of the range are worth knowing.  The head cannot come
closer than three samples to what is being written, so above about a
**third of the sample rate** -- **16kHz** at 48k -- the knob stops
moving.  And the interpolator that buys the exact tuning holds its
phase best low in the band: the first tooth lands where it is asked,
while the highest teeth of a comb tuned into the kHz drift flat by a
few tens of cents.

## input.feed

How much of the loop comes back, **-0.99** to **0.99**.

Not a blend: **+6dB** at **0.5**, **+20dB** at **0.9**, **+40dB** at
**0.99**, and nothing trims it -- the last tenth of this control is
20dB of level as much as a longer ring.

Negative inverts the loop and moves the teeth with it.

## input.damp

A one-pole low pass inside the feedback loop, so every pass comes
back darker than the last.  Low is dark.

**20kHz**, where it starts, is an exact bypass: the component is
unchanged until this is moved.  It takes level as well as top -- at
`freq` **200Hz** and `feed` **0.9**, **500Hz** left a fifth of an
impulse's energy.

## input.mix

Comb against dry.  At **1** the resonance alone; below that a dry
copy is summed back out of phase with the comb's troughs, so the
notches get deeper -- **12dB** deeper at **0.5** -- while the peaks
come down.

## output.audio

The comb, `mix` already applied.  Nothing in here is level
compensated -- see `feed`.
