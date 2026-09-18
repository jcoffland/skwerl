Four one-pole stages in series with the last one fed back to the input: the
ladder, and the sound of it.

The feedback runs through a saturator, which is the whole difference from
Filter SVF. A shaper after a filter colors what came out; here it is inside the
resonance, limiting the peak as it is being made. So this filter has a
character it applies whether you ask for one or not -- at **0dBFS** in, with
`drive` at **0**, the third harmonic is already **-28dB**. Feed it around
**-20dBFS** for a filter that mostly gets out of the way, or push it.

Two ports say what it is, and they are orthogonal: `type` is the shape mixed
out of the cascade and `mode` the circuit it is mixed out of. `res` is the
feedback gain and not a Q: it does not mean what Filter SVF's `res` means at
the same number.

## input.audio

The audio to filter. Both channels run on one set of coefficients but keep
their own four states.

## input.freq

The cutoff of all four stages, wherever `type` takes its output from. One
filter per voice.

Smoothed rather than slew limited: modulation up to **100Hz** arrives
essentially untouched, **300Hz** is **-1.2dB** and 28 degrees late. The
feedback carries no delay at all, so the resonance stays at `freq` right up to
the top of the range instead of detuning as the cutoff rises.

## input.res

The feedback gain **k**, **0** to **4**. Not a Q, and not a level: it does two
things at once, and both are exact.

It lifts the peak at `freq`, to **1/|4-k|** of the passband -- **0** leaves
`LP24`'s own **-12dB** corner, **2** is **-6dB**, **3** is **0dB**, **3.9** is
**+20dB**.

And it thins the low end, to **1/(1+k)** -- **-6.0dB** at **1**, **-9.5dB** at
**2**, **-12.0dB** at **3**. That is what a ladder does and it is left alone:
`trim` is the way back, not a correction inside the filter.

At **4** the loop is exactly at its oscillation threshold, and the saturator
holds it just under: an impulse there is still ringing three seconds later and
loses about **1dB** in ten. It never starts on its own, however long it is left.

That threshold is `Norm`'s. Spreading the stages' cutoffs moves it UP, never
down, so `Acid` reaches it at **4.008**, `Dirty` at **4.002** and `EMS` at
**4.051** -- past the end of the travel. No mode oscillates either, and all of
them ring a little less hard than the Moog for the same reason.

On a compensated mode `res` is a level as well: `Acid` lifts its whole response
by **1 + 0.9k**, which is **+13dB** at the top of the travel.

The peak is **3dB** louder for every stage the shape takes it out before, since
the feedback is always from the fourth: at `res` **3** it is **0dB** on `LP24`,
**+3dB** on `LP18`, **+6dB** on `LP12` and **+9dB** on `LP6`.

## input.drive

Gain into the input saturator, **0dB** to **36dB**. It is not an output level
-- that is `trim` -- and it does not reach the feedback saturator, which is
always there.

What it does depends on how hot the input already is, because tanh does.
Third harmonic, measured at **1kHz** through `LP24` at **5kHz**:

- **-20dBFS** in: **-66dB** at **0dB**, **-42dB** at **12dB**, **-22dB** at **24dB**
- **-6dBFS** in: **-39dB**, then **-20dB**, then **-15dB**

Past about **24dB** the saturator has run out and more drive changes almost
nothing. The level rises with it -- **+11dB** at **12dB** of drive on a quiet
input, and only **+6dB** on a loud one, since that one is already compressing
-- so expect to pull `trim` down as you open it.

## input.trim

The output level, **-24dB** to **+34dB**, after the filter. Exactly transparent
at **0dB**, where it is skipped rather than computed.

## input.type

The shape, at a slope: `LP6` to `LP24`, `HP6` to `HP24`, `BP12` and `BP24`.
One pole per **6dB** an octave, measured.

These are not different filters. There is one cascade of four stages with one
feedback path around it, and a shape is a weighted SUM of its five nodes -- the
input to the stages and each stage's output. A lowpass is the bare output of
the 1st, 2nd, 3rd or 4th stage; a highpass is the binomial of the same nodes,
since one stage is a one-pole lowpass and one minus it is a one-pole highpass.
The Oberheim Xpander's trick, not Moog's.

Two things follow from the feedback being taken from the FOURTH stage whatever
is mixed:

- one resonance, at `freq`, on every shape -- including an `LP6` that resonates, which a single Butterworth pole cannot
- the shallower shapes are LOUDER at resonance, **3dB** a stage: `LP6` at `res` **4** peaks at **3.6** where `LP24` peaks at **1.5**

A highpass passes no DC at all, exactly, at any resonance -- the weights sum to
nothing where every node is worth the same. A band-pass is scaled to peak at
unity with no resonance.

## input.mode

Which CIRCUIT the shape is mixed out of -- the same four stages wired the same
way, with a different saturator, their cutoffs spread a little, and the
resonance thinning compensated. Orthogonal to `type`: every pairing is a
filter.

- `Norm` -- the Moog transistor ladder. What everything else here is measured against
- `Acid` -- 303 diode ladder: compensated, so the low end survives the resonance
- `EMS` -- Synthi diode ladder, the most aggressive: widest spread, hardest saturator
- `Dirty` -- the Moog with heavier, asymmetric drive and nothing else changed

The squelch of `Acid` is compensation and compression inside the cascade, not a
different slope. It is also **much** hotter than the rest -- full tilt it runs
at **1.0** RMS against `Norm`'s **0.27** -- so reach for `trim` on it. `EMS` and
`Dirty` are the other way, about **5dB** down, since a harder saturator limits
sooner.

Every mode but `Norm` saturates inside the cascade as well as at the feedback,
which costs a little over twice the CPU. Nothing is paid for it on `Norm`.

## output.audio

The filtered audio, times `trim`.

Bounded wherever the controls are put: a full-scale input through a cutoff
sweep with `res` at **4** and `drive` at **36** peaks at **1.50** on `LP24` and
**3.6** on `LP6`. What is over **1.0** there is the resonance and not the
signal -- the saturators bound what goes INTO the loop, and the peak comes out
of it.

## state.response

The magnitude response of the settings the DSP is running: **20Hz** to
**20kHz** across, **-42dB** to **+18dB** up.

Exact, and not an approximation of an analog prototype: the filter resolves its
feedback with no delay, which makes it the bilinear image of the ladder this
curve evaluates. Measured, the two agree to **0.0002dB** on `Norm` and
**0.026dB** on a mode.

What a mode changes about its poles is in the curve -- the spread, the
compensation, and the droop its DC blocker puts on the bottom of the range. Its
saturators are not, and cannot be: a magnitude response is the small-signal
behaviour, and this filter compresses hard above that. At **-6dBFS** in, `Acid`
runs **11dB** below the curve drawn for it. Read the curve as where the filter
is set, not as what a loud note will measure.

The low-end thinning is in it, since that is response. `drive` is not either,
for the same reason as the saturators, and neither is `trim`, which is a level.

One curve per distinct set of voice parameters -- an unmodulated poly patch is
one curve, not sixteen -- newest on top, with an amber line at its `freq`.
