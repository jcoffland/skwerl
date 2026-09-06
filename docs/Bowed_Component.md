# The Bowed String and the Body

`Bowed` is a bowed string, `Body` the box in front of it. Together with the
`Cello` entry in the `strings` library they are a bowed instrument, and
`cello-test.skwerl` is what one sounds like playing a piece.

Read `String_Component.md` first: the loop's losses, its dispersion and its
tuning compensation are shared with the plucked string, and only what differs is
written down here.


## Why a bow cannot be a mode of `String`

A bow is a friction junction **at a point**. What the friction law needs each
sample is the string's transverse velocity at the bow, which is the sum of the
two travelling waves arriving there:

```
v_bow_point = v_from_bridge + v_from_nut
```

`StringLoop` folds both directions of travel into one delay line. That is the
right thing for a pluck -- the excitation goes in at a point and comes out at
the bridge, and nothing in between needs a name -- but it means the sum above
does not exist anywhere in it. There is no coefficient to change and no mode to
add; the quantity is absent from the representation.

Nor can a separate `Bow` component get it over a wire. `BufferEngine.compile`
plans depth-first, so a feedback edge costs a whole block: the friction would be
reacting to velocities 128 samples old, which at a cello's C2 is a third of a
period. The split has to be inside one `process()`.

So `algo/BowedString.js` holds two delay lines meeting under the bow. Each
carries the round trip of its own section -- the two rails of a section fold
together the same way the plucked string's whole loop does, because the far end
is a plain reflection -- and their lengths sum to one period:

```
bridge line:  beta * total          bow -> bridge -> bow
neck line:    (1 - beta) * total    bow -> nut -> bow
```

The bridge line carries the string's losses, `StringLoop`'s loss one-pole and
dispersion cascade, applied once per round trip. Both ends invert, so the pair
of inversions leaves the round trip in phase. What comes out of the bridge line
is the wave arriving at the bridge, which is proportional to the force on it --
at a rigid termination the reflected velocity wave is the incident one negated,
so the velocities cancel and the forces add.


## The friction curve

Not a table. The reflection coefficient comes from balancing the friction
against the string's wave impedance, which is PASP's own derivation:

```
R_b(v) v = R_s [v+ - v]      ->      rho = r/(1 + r),   r = R_b/(4 R_s)
R_b = force * mu(|v|) / |v|
```

Substituting `R_b` and cancelling `|v|` leaves one line:

```
rho = f*mu / (f*mu + 4|v|)
```

and every good property here falls out of it:

- **Sticking is `|v| -> 0`**, and `rho -> 1` there on its own. The heuristic
  `min(1, (|v| s + 3/4)^-4)` table this replaces had to be *clamped* at 1,
  which sat it exactly on the passivity boundary; this stays strictly under.
- **Lifting the bow is `force -> 0`**, and `rho -> 0` there. The table could not
  do that at all -- its coefficient at rest was 1 whatever the force was, and a
  coefficient of 1 is a rigid clamp, so a bow left resting on a string is a
  mute. The old model needed a hand-placed bow speed under which the bow counted
  as lifted. That constant is gone.
- **`force` is in units of the string's wave impedance**, since the two only
  ever appear as the ratio `R_b/R_s`. Carrying the impedance separately would
  be carrying a constant.
- No `pow` and no clamp. Cost came out a wash all the same -- 0.26% of a core
  per voice against 0.28% -- because a second divide arrived with them.

`mu` is static up to a break-away velocity and falls as `1/v` past it: the flat
centre and the corner of PASP's piecewise table, which is what gives the release
its edge. Past the corner `rho` falls as `1/v^2`, so the injection peaks and
then drops away -- a bow that is slipping cannot put in more energy by slipping
harder, and that is the limit that keeps this bounded with no clamp anywhere.

Two things about `mu` were wrong on the way here, and both are worth keeping:

**A floor under the friction ruins it.** Taking `mu = mu_d + (1-mu_d)/(1+t^2)`
with a dynamic coefficient of 0.28 left `rho` still at 0.65 at twenty times the
break-away velocity. That is a soft saturator, not a bow: it never lets go, so
there is no Helmholtz motion and no oscillation to speak of. Measured, the floor
cost 26 dB and every harmonic above the second. PASP says the slip friction
"approaches zero with increasing differential velocity", and it means it.

**The exponent is measured, not derived.** PASP gives `rho` but only describes
the friction behind it, and calls its own piecewise table "coarse compared to
measured bow characteristics". Over a grid of three exponents and six break-away
velocities, `1/v` gave the widest span of tone from the force control and the
best tuning -- 1.2 cents worst across six pitches -- and it is the cheapest.


## Bow speed and bow force are one coordinate system

Taken separately -- `bow` an absolute velocity, `force` an absolute force -- the
two controls make each other useless. Every force has its own usable bow range,
and worse than that, the level **bifurcates**: measured at 110 Hz over a 5x5
grid, it jumps 36 dB somewhere partway up the bow's range, and there is no force
that avoids the jump.

That is Schelleng's diagram, and it is the physics rather than an artefact. The
least bow force that will sustain Helmholtz motion and the most that will not
crush the string **both scale with bow velocity**. A friction curve pinned to an
absolute break-away velocity therefore leaves the playable band somewhere
different at every dynamic, and a fixed force walks in and out of it.

So `Bowed` scales the break-away velocity and the force together with the bow
speed. `rho` then depends only on the relative velocity **as a fraction of the
bow speed**, and the model comes out exactly scale-invariant. Measured over a
6x6 grid:

| force | sawtooth error at bow 0.0015 / 0.006 / 0.025 / 0.1 / 0.3 / 0.6 |
|---|---|
| 0.3 | 15 / 15 / 15 / 15 / 15 / 15 dB |
| 1 | 18 / 18 / 18 / 18 / 18 / 18 dB |
| 2 | 12 / 12 / 12 / 12 / 12 / 12 dB |
| 4 | 2 / 2 / 2 / 2 / 2 / 2 dB |
| 8 | 1 / 1 / 1 / 1 / 1 / 1 dB |
| 20 | 2 / 2 / 2 / 2 / 2 / 2 dB |

Identical down each column, not merely similar. `bow` is then **52 dB** of
loudness that rises the whole way, at 6 dB an octave of bow speed, with the tone
unchanged to 0.0 dB; and `force` crosses the Schelleng minimum inside its own
range -- 15 dB of sawtooth error at 0.3, where the string cannot hold the motion
and the tone is raw, down to 2 dB at 20, where it is a clean ramp.

`force` does move the level, by 12 dB. It should: under the Schelleng minimum
the string is both raw **and** quieter, because it is not holding the motion.
What the test asserts is that the tone is the larger half of what it does.

This scaling is the **one deliberate departure from the physics** in the
component. Rosin's break-away velocity is a property of the rosin, not of the
arm. What justifies it is that the band it keeps you inside is real, and that
following it is what a player's arm does anyway -- but it is a playing model
laid over a physical friction law, and it is worth knowing which is which.

The reference is the **block's** bow speed rather than the sample's, so the
rosin does not chase its own jitter, and an attack lands with the force the note
is going to be played at.


## Helmholtz motion, and why there is no `stiff` knob

A string in Helmholtz motion puts a ramp into the bridge, so its partials fall
6 dB an octave. Summed over 2..10 that gives one number for "is the bow driving
this, or is it ringing on one mode" -- `sawErr` in the test.

Dispersion destroys it. Helmholtz motion is every partial moving as **one**
period; stretch them apart and the bow stops building a sawtooth and settles on
a single mode, which measures as a sine and sounds like one. At the plucked
string's `STIFF_MAX` of 0.35, `stiff` at its own default of 0.25 put the second
partial 16 dB down instead of 6 and took the sawtooth error from 4 dB to 23.

Gridded, there is no setting that is both audible and playable. The entire
range in which the tone survives moves the eighth partial by 0.5 to 2.5 cents,
which is inaudible; anything audible is broken. So dispersion is a constant
here, not a control, and the constant is the measured optimum:

| dispersion share | mean sawtooth error over nine pitches |
|---|---|
| 0 | 7.2 dB |
| 0.0095 | 6.6 dB |
| 0.0134 | 4.9 dB |
| **0.0164** | **4.4 dB** |
| 0.0232 | 6.0 dB |
| 0.0268 | 9.1 dB |

Worse in both directions, which is the interesting part: a little inharmonicity
**helps**, because it breaks up the exact mode locking that otherwise leaves the
spectrum with holes in it. That is why the value is not simply zero. It costs
1.2 cents of stretch on the eighth partial, which is what makes it affordable.

`stiff` was also doing nothing above about 300 Hz, where the dispersion's share
of a short loop clamps out -- the 349, 440, 587 and 880 Hz columns of that table
are identical at every setting. A knob dead over half its instrument's range and
inaudible over the rest is not a knob.


## Scales and units

| port | scale | range | default | why |
|---|---|---|---|---|
| freq | log | 20 - 4000 Hz | 110 | |
| bow | log | 0.0015 - 0.6 | 0.06 | a velocity; every doubling is one step louder. 52 dB, straight, no cliffs |
| force | log | 0.1 - 20 | 6 | normal force per unit bow speed, in units of the string's impedance. Crosses the Schelleng minimum around 2-4 |
| pos | log | 0.02 - 0.95 | 0.12 | real bowing is a tenth to a sixth from the bridge; what is heard goes as 1/pos |
| decay | log | 0.3 - 20 s | 2 | under 0.3 s the loop loses more than the bow can put back and it stops speaking |
| bright | log | 200 - 20000 Hz | 12000 | high on purpose -- see below |
| noise | lin | 0 - 4 | 0.2 | rosin, and past 1 a bow scrubbing |
| symp | lin | 0 - 0.3 | 0.012 | what the strings on one bridge take from each other |
| mute | log | 0.03 - 8 s | 0.4 | the finger coming off |

### A range stops where the effect stops, not where the instrument does

These were first set to where a cello lives, which is the wrong criterion: it
walls off sounds that are worth having just because no cello makes them. The
criterion is whether turning the knob further **does** anything -- and it is
worth measuring, because the two get confused easily. What is over each end:

| port | past the end | so |
|---|---|---|
| `pos` above 0.5 | **not** a mirror. Only the bridge side carries the loss filter and the dispersion, so the two sections are not interchangeable: the second partial is 7 dB down at 0.3 and level with the fundamental at 0.9 | opened to 0.95 |
| `force` below 0.3 | the string whistles without speaking -- 50 dB down and nothing like a sawtooth | opened to 0.1 |
| `noise` above 1 | the jitter takes the bow speed negative for part of each cycle: a bow scrubbing rather than drawn, and the tone keeps moving | opened to 4 |
| `symp` above 0.08 | the neighbour takes the note over, and a unison is still stable at 0.4 | opened to 0.3 |
| `Body.size` outside 0.35..2.5 | a matchbox resonating at 1.2 kHz still resonates | opened to 0.08 - 5 |
| `Body.lo` above 0 | a box that radiates *more* at the bottom. No box does; it is still a sound | opened to +18 dB |
| `OpenStrings.couple` above 0.06 | the open strings become the instrument and the input is just a way to excite them | opened to 0.4 |

And what stays shut, because there is genuinely nothing there:

| port | past the end |
|---|---|
| `bow` above 0.6 | the tone is scale-invariant, so it is only louder -- and a fader already does that |
| `decay` above 20 s | bit-identical. `GAIN_MAX` caps the loop, so the knob stops connecting to anything |
| `decay` below 0.3 s | -178 dBFS. Silent, not raw |
| `force` above 20 | the level collapses 29 dB with the tone unchanged. A choked bow is a cliff, not a range |
| `bright` below 200 Hz | the bow cannot overcome the loop's loss and the string stops speaking |
| `bright` above 20 kHz | exactly a bypass |
| `Body.size` above 5 | the air mode is under hearing; the knob is only turning off the bottom of the bank |

Widening a range does not change a value **inside** the old one -- a value is
absolute, and only the knob's position moves. The golden came out bit-identical
across all of the above, which is what says so.

It does change a value that was **outside** it, though, and that is worth
knowing: a stored value past its port's maximum is silently clamped on load, so
widening un-clamps it. `test/lib/graphs.js` had the plucked string's `couple` at
0.18 while its maximum was 0.1, so that graph had been running at 0.1 and
testing something other than what it said. Widening to 0.2 changed its output,
which is the golden doing its job.

A project's stored `min`/`max` are ignored on load -- `AudioComponent` takes the
range from the class and copies only `value`, `mod`, `modMode` and `midi` off
the file. So a range change needs no project regenerated, and cannot leave an
old range behind in one.

`bright` sits far higher than the plucked string's 4 kHz. A bow needs its first
ten partials undamped to build a sawtooth out of them, so a corner under about
ten times the fundamental costs the tone its edge as well as its top: at 440 Hz,
dropping `bright` from 10 kHz to 3 kHz took the sawtooth error from 8.6 dB to
32.5. It is a tone control with a floor, which is unusual for the project and
the reason it is commented in the source.

`noise` is **multiplicative** on the bow speed, because it is the speed that
varies -- a noise added instead would hiss on just as loudly with the bow
lifted. It is also scaled by `sqrt((2-c)/c)` for the one-pole that shapes it: a
one-pole cuts white noise's deviation to `sqrt(c/(2-c))` of what went in, so
without that factor the knob's own number is off by six and the control reads
as broken. It did, for a while.


## The body

`Body` is a cascade of peaking biquads plus a low shelf -- eleven of the violin
family's signature modes at a cello's frequencies: two air resonances, the two
main corpus modes, the cluster above them, a transition hill and the bridge
hill. Representative of the family rather than measured off one instrument.

Bells in **series**, not bandpasses in parallel. A box's response is a flat path
with humps in it, and a parallel bank throws away everything falling between the
resonances, which on an instrument body is most of the sound. It also means
there is no dry/wet control, because there is nothing to mix: every level at
0 dB is a bypass, flat to within 0.0000 dB, which `test/bowed.js` asserts.

That bypass property is worth defending, because it is what lets the mode set
grow without the component quietly becoming a gain. Each mode carries a `w`, its
share of its band's control, so adding modes makes the response **denser**
rather than louder -- eleven modes peak around 9 dB where the original five
peaked at 15.

`lo` is a low shelf under the lowest air mode, where a box radiates almost
nothing. It is most of why a real cello's bottom C has so little fundamental in
it, and it follows `size`, because it is the same air resonance.

`size` scales the box modes and **not** the bridge hill. The hill is the bridge
rocking, and a violin's bridge is not much smaller than a cello's, which is why
every instrument in the family has its hill in the same octave. Measured: the
air mode moves 196 / 98 / 49 Hz across sizes 0.5 / 1 / 2 while the hill stays at
2300 Hz to within a cent.

It is outside the string for the reason the guitar's cabinet is: one set of
rails then makes a violin, a viola or a bass by changing the box in front of it.
And because the box does not care what is in front of it -- `cello-test` puts a
plucked `String` through the same component for its pizzicato part.

Coefficients are set only when a control moves. A box holds its resonances
still, so the transcendentals behind them are not worth paying per sample across
a chord.

**Measure a filter bank with a sine, not with noise.** A noise-driven DFT bin is
Rayleigh-distributed: at 98 Hz a half-second window holds fifty cycles, and one
bin of that reads several dB off the true response. It hid a 24 dB notch
completely -- the measured span of `air` came out 18 dB instead of 48, and the
mode frequencies wandered by 100 cents. Swapping to a sine per point took the
same assertions from "roughly" to 47.1 dB measured against a 48 dB nominal, and
cross-band leakage from 4 dB to 0.00.


## Two kinds of sympathetic resonance

They are different things and neither replaces the other.

**`Bowed.symp`** is the strings being bowed reaching each other through one
bridge -- a double stop. A voice only exists while a note does, so this can only
ever couple notes that are sounding. On the three-voice chord part of
`cello-test` it says something; on a single line it says almost nothing.

**`OpenStrings`** is the strings that are *not* being played, which by
construction voice coupling cannot represent.

### The junction has to be summed from the reflections

This is the part that was wrong, and it is worth keeping because the failure was
loud. `Bowed` runs sample-outer / voice-inner for it -- every string's
contribution has to be known before any of them is written, or the one written
first is answering a bridge the others have not reached yet.

The question is *which* quantity to sum. Summing what ARRIVES at the bridge and
adding a share back:

```
bRefl = -filtered(arr)          common = onepole(mean of arr)
bRefl + symp * common
```

is wrong. The two terms come through different filters, so at the frequencies
where their phases oppose, the coupling **adds** to the reflection instead of
reducing it. Measured: four strings in unison grew **32 dB**, and a lone string
went 10 cents flat because the one-pole's phase landed in its loop.

Summing the REFLECTIONS and subtracting is right:

```
common = onepole(mean of bRefl)
bRefl - symp * common
```

Now the coupling term is a scaled copy of the very signal it modifies, so the
in-phase mode comes out at exactly `gain * (1 - symp)` at every frequency and
cannot grow, and the anti-phase modes -- where the mean is zero -- are left
alone. That is `StringModel`'s structure, and the reason it is that way.

Measured after the fix: four strings in unison over 15 s, 1.13x. A lone string's
pitch moves 1.02 to 1.10 cents from symp 0 to 0.02, and its level 0.3 dB.

A passive junction must include its own diagonal, so `symp` on a single voice is
a loss rather than a coupling -- which is real, a bridge that lets sound out is
a loss, but it means the tests measuring the string itself set it to zero,
exactly as `string.js` does for the plucked one.

### Gridding it

By what a silent string on the same bridge answers with:

| symp | halo, below the bowed string |
|---|---|
| 0.008 | -38 dB |
| 0.015 | -16 dB |
| 0.03 | -10 dB |
| 0.08 | -8 dB |

A real sympathetic response is 20 to 30 dB down, so the default sits just under
that knee at 0.012. Past 0.05 it stops being a halo: at 0.2 a double stop's
cross-talk goes **positive** -- each string carrying more of its neighbour than
of itself -- which is why the range stops at 0.08.


## Open strings

`OpenStrings` is the three or four strings the bow is **not** on: undamped,
always there, hearing everything the bridge does. Any note sharing a partial
with one of them rings it, and what comes back is at the string's own pitch.

This is the thing a `symp` cannot do, `Bowed`'s own included. Coupling runs
between voices, and a voice only exists while a note does -- so it says nothing
about a string that is simply sitting there, and in a patch where every voice is
played the halo is masked by the direct sound. Here the resonators exist whether
anything is playing or not, which is what a real open string is.

Measured, driving a cello set with a sine burst and listening after it stops:

| drive | halo, relative to the note |
|---|---|
| 220 Hz (open A3) | -14 dB |
| 293.66 Hz (D4, twice open D3) | -14 dB |
| 82.41 Hz (F2, sharing no partial) | -37 dB |

22 dB of selectivity, and the halo rings at 220.00 Hz to within 0.0 cents. The
middle row is the important one: the halo turns up on notes all over the
instrument, not only on the four the strings are tuned to.

**`couple` is gridded against sustained material, and it has to be.** A
resonator bank accumulates, so a value that is a tasteful shimmer on a burst
becomes a second instrument on a held chord. Measured on 20 bars of
`cello-test`, against the mix's own level: 0.007 puts the halo +1.2 dB, 0.015
puts it +2.5, and 0.045 puts it **+7.1** -- so the useful part of this control
is the bottom of it, and the default sits there.

### Excite a plucked cello with red noise, not white

Reported by ear, then measured: swapping the pizzicato part's excitation from
white to red made it **9.5 dB** more efficient through the same string and body
(-34.4 to -24.9 dBFS over 32 bars) and took its crest from 35 dB to 27. A finger
pulls a gut string, it does not strike it -- white noise spends most of the
burst up where a cello radiates nothing, and the string throws it away. Worth
knowing for any plucked model: the excitation wants its energy where the
instrument radiates.


### `couple` and `decay`

`decay` is a second level control here, and there is no honest way around it: a
resonator that rings longer really does build further. Normalizing it out by the
steady-state gain `1/(1 - g)` was tried and is wrong twice over -- `1 - g` is
0.004 at these decays so it buries the halo 48 dB, and being a steady-state
figure it over-corrects on anything shorter than the tail while leaving the
dependence in place anyway.

It **belongs after a Voice Sum**, and it is the one component here that really
does: an instrument has one set of open strings however many notes are being
played on it, so a per-voice copy multiplies the halo by the polyphony.

It sets no `live`. These strings never stop -- they answer whatever passes
through, and there is always something -- so claiming a voice would pin it for
good. Like a reverb, it holds a tail rather than a note.

No scattering junction, either. The coupling here is one-way: the bridge drives
the strings and their output is added on top, with no return path to the source.
Each string is its own loop with a gain under one, so there is nothing for a
junction to make passive. A real open string does load the bridge back, and
ignoring that is the standard simplification.


## The library entry

`Cello`, in `media/libraries/strings.skwerl-lib`, generated by
`tools/MakeCello.js` -- which **merges** into that file rather than rewriting
it, because the `Electric Guitar` entry beside it was tuned by hand.

```
env (ADSR) --> amp (Math, x) --> str (Bowed) --> bdy (Body) --> out
                    ^
                   vel
```

`vel` scales the bow envelope rather than a gain after it. On a bowed string the
dynamic **is** the bow speed: a velocity that only turned a volume down would
give a loud note played quietly instead of a quiet one.

`str.bow` takes the product in `scale` mode, so the signal sweeps the port from
where it rests -- its own minimum -- up to where the knob is set, geometrically.
The knob is therefore the bow speed the envelope reaches. And because the normal
force is scaled by the bow speed, the release carries the force down with it and
takes the bow off the string; there is no threshold involved.

`amp` must **multiply**. With `op` left at its default `'+'` the velocity is
added to the envelope instead, the sum never falls back under the lift speed,
and the note is held open by a bow resting on the string. The instrument still
plays -- it just never releases -- which is why `test/bowed.js` asserts the
level 0.6 s after note-off rather than only that a note sounds.

The consequence of a multiply is that **`vel` has to be connected**. `Math.x`
and `Math.y` cannot hold a value (above), so an unwired `vel` is a zero and the
instrument is silent. The guitar avoids this by modulating a gain port, which
has a default and so degrades to unity; there is no equivalent port here,
because the thing being scaled is a bow speed and it has to pass through a
multiply.


## Vibrato lives in the patch, and it costs five components

Two engine rules collide here, and the result is worth writing down because the
obvious constructions both fail.

A port takes exactly one source (`comp.sources` is a Map), and the piano roll is
already using `freq`. So the vibrato has to be **multiplied** into the pitch by
a component rather than modulating the pitch port.

The natural next move is to put the depth on the multiplier's own port -- a
0.9..1.1 range with `mod` 0.055 in offset mode, so a full-scale LFO moves it
+/-1.1%. That does not work either. A port whose class config declares no
`default` has its `value`, `mod` and `modMode` wiped on load (AudioComponent,
"Setup input ports"), and `Math.x` and `Math.y` declare neither -- they are pure
wire inputs. The invented range is dropped, the LFO arrives raw, and the file
looks correct while doing nothing: measured, +/-1.2 cents instead of +/-19.

So every number needs a component that can hold one:

```
lfo --> vAmt (x) --> vHz (x) --> vSum (+) --> Cello.freq
          ^            ^           ^
        vDep         freq        freq          depth*lfo, freq*that, freq+that
      (Constant)
```

`Constant.value` has a default, so it holds a value; `Math.op` is an enum, so it
holds one too. Five components for +/-19 cents. A dedicated pitch-modulation
component would be one, and that is the right fix -- this is written out because
it is what the engine can do today.

Two traps inside that: `Math.op` is an enum, and a stored enum is read from
`.value`, so writing a bare `'x'` leaves it at its default of `'+'`. Silent, and
the graph looks identical. It bit the Cello's own velocity multiplier as well as
the vibrato -- see below.


## Cost

Two delay lines and one friction table per voice, and 32 KiB of buffer per voice
-- both lines are sized for 20 Hz, so each rounds to 4096 floats.

Measured at eight voices, against wall clock:

| | per voice |
|---|---|
| `Bowed` | 0.38% of a core |
| `StringModel` | 0.41% |
| `Body` | 0.40% (eleven modes and a shelf) |
| `OpenStrings` | 0.51% for the whole instrument |

`Bowed` was 0.25% before `symp`. The shared bridge is what costs the other half:
sample-outer / voice-inner touches every voice's state on every sample, where
voice-outer kept one string's two delay lines and its filters in cache for a
whole block. That is the price of the coupling being exact, and it is charged
whether `symp` is turned up or not.

The two strings now cost about the same, which is roughly right: the bowed one
has twice the delay lines and one friction curve, the plucked one has two
polarizations and a friction-free loop, and both carry the same bridge junction.
The friction itself is two divides and three multiplies -- next to nothing
beside two interpolated reads.

`Body` is twelve biquads now, so sixty multiplies a sample per channel, and its
coefficients cost nothing unless a knob moves. Going from five stages to twelve
cost 62% rather than 140%, because the per-stage loop was never the whole story.

`OpenStrings` is four more delay lines -- as much as two bowed voices -- but
once for the whole instrument rather than once per voice, which is the entire
reason it sits downstream of the collapse.


## Traps

**Measuring a window that runs off the end of the buffer.** Four times in this
work. `rms` returns NaN and every comparison against it passes; `findFreq`
returns the frequency it was seeded with, which looks like a perfect result.
Both were reporting a component in perfect tune while it was in fact silent.

**Believing the pitch under the bow.** A stick-slip oscillator need not run at
exactly the round trip it sits on. With the heuristic table it came out 6 to 8
cents sharp and the offset moved with `force`, so the bowed pitch could not tell
you whether the delay lines were right. Lifting the bow can: at bow 0 the
friction injects nothing, so what is left is a plain linear loop and its free
ring is the round trip. That measures 0.11 cents, and it is the assertion that
catches a wrong interpolator or a missing `loopDelay` compensation.

The physical friction law then closed most of that gap on its own -- the bowed
pitch is now inside 1.4 cents across ten pitches, either side rather than always
sharp. Which is a nice result, and also why the free-ring assertion still has to
exist separately: it is the one that does not depend on the friction at all.

**A one aggregate number hiding a broken spectrum.** "Partials 1-3 against 6-12"
said 30 dB and looked merely dull. The full series said the second partial was
26 dB **above** the fundamental -- the model was chaotic, not dull. Print the
series before trusting a summary of it.

**Assuming the loss filter is the reason something is dull.** It was the obvious
suspect, and `bright` from 1 kHz to 20 kHz moved the tilt by 3 dB. The dullness
was dispersion, in a knob that looked unrelated.

**A one-pole quietly rescaling a control.** `noise` was inaudible across its
whole range because the smoothing one-pole cut the jitter to a sixth of what the
knob asked for. Any control whose value passes through a filter before it is
used needs the filter's own gain taken back out.

**Testing `mute` with the gate held.** It only acts after a release, so a span
measured with the note held reads 0.0 dB -- and that is the control working
correctly.

**A friction floor that reads as a working model.** With `mu` floored at a
dynamic coefficient, everything still ran, the pitch was right, and the sawtooth
error at one setting looked fine. What was actually happening is that `rho`
never fell below 0.65, so the bow never let go and the whole junction was a soft
saturator. Check the coefficient's asymptote, not one sample of it.

**A physical law does not come with an interface.** `rho = r/(1+r)` is derived
and correct, and dropping it in with absolute controls made the instrument
unplayable -- a 36 dB level bifurcation partway up the bow range. The fix was
not in the law but in what feeds it. Getting the physics right and getting the
control right are two jobs.

**A resonator bank's level control has to be gridded on sustained material.**
`couple` looked right on a burst and was +7 dB on the mix. Anything that
accumulates behaves differently on a note than on a piece, so grid it on the
piece.

**A `max: 0` port trips test/curve.js by design.** `Body.lo` joins
`Compressor.thresh` in that file's EXPECTED set: the old `portScale` read
`cfg.max || 1`, so a declared maximum of zero came out as one. It is the old
implementation that was wrong, and the set is there to say so -- but a new port
with `max: 0` will fail the suite until it is listed.

**A span assertion that hardcodes its endpoints stops testing the range.** When
`force` and `noise` widened, their span checks went on measuring the old
endpoints and passing. They read min/max from the config now, so widening a
range widens what is asserted about it.

**And comparing two endpoints only works on a monotonic metric.** `pos` is a
comb: what it changes is which partials are present, not a number that rises,
so its two ends read 3.7 dB apart while it moves 20 dB in between. Sample
across a range, not at it.

**A stored value past its port's maximum is silently clamped.** `test/lib/graphs.js`
asked the plucked string for `couple` 0.18 against a maximum of 0.1 and had been
getting 0.1 for as long as it existed. Nothing reports it -- the file says one
thing, the engine does another. Widening the range is what surfaced it. Worth a
sweep over every library, project and test graph after any range change; there
was nothing else.

**A structural test that cannot see a wrong enum.** "Every face element names a
port that exists" passed the whole time the Cello's velocity was being added
instead of multiplied. The graph is the same either way and the instrument still
makes a sound; only its release is gone. Assert the behaviour, not the wiring.
