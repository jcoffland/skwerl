# Making a Psytrance Song

Everything that cost real time while building `nightbloom.skwerl` (146 BPM, A
minor, 288 bars) and the `obsidian` family (150 BPM, F# Phrygian, 160 bars grown
to 224).  Genre facts are sourced from producers; everything else was measured
in the Node harness on these two songs.  Read it as a list of traps, not a
tutorial.

## Method

Author the song as a **generator script**, render it **offline**, and
**measure** it.  Then hand the file to a human, and from that point **patch it,
never regenerate it**.

Reasons, in order of how much they hurt to learn:

- A browser can't be the loop.  The harness renders ~2.7x real time
  single-threaded — 135 s for `obsidian-3`'s 358 s.  That is fast enough to
  change one number and re-measure, and far too slow to mix by ear-and-drag.
- A generator gets component configs from `AudioComponent.getConfig()`, so they
  match the current schema.  Files authored by hand against an older schema rot
  silently — `psi-test.skwerl` still carries a dead `loop` input from before
  `Curve`/`BeatSeq` had `play`.
- The moment the human retunes anything, the generator is stale.  On
  `obsidian-2` the kick and bass were rebuilt by hand and four leaves deleted;
  regenerating would have thrown all of it away.  Write a patch script that
  loads the file, edits the parts you own, and writes it back — then diff
  component-by-component to prove you touched only those parts.

Keep the generator.  Offer to move it to `tools/` if the song needs further
editing as code.

## Engine facts to know before authoring a single value

These are not sound-design opinions.  Get any of them wrong and the song is
quietly broken in a way that is hard to hear and easy to misdiagnose.

**A gain port is linear in dB.**  `{type:'signal', min:-60, max:20, rest:-60}`
with `modMode:'scale'` gives

```
dB = -60 + x * (fader + 60)        =>   x = (wanted_dB + 60) / (fader + 60)
```

A lane or velocity at `0.5` is **−30 dB**, not half.  Author every level in dB
and convert.  Ghost notes and teases written as raw 0..1 vanish.

**`Math` with op `x` is a signal node.**  Using one as a VCA collapses the
instrument to mono — it silently discarded a clap's ping-pong and the hats'
stereo noise.  Use `GainPan` (`MixPan(1)`), which is audio in, audio out.
`nightbloom-3.skwerl` still has this bug.

**A `BeatSeq` velocity lasts only its own step.**  Multiplying a voice by `vel`
truncates any envelope longer than one step: a kick died at 102 ms mid-decay, a
zap's echoes at 411 ms.  The fix is one pattern, used everywhere:

```
BeatSeq.vel  -> SampleHold.signal (smooth 0, gated by the same gate)
SampleHold   -> GainPan.gain0     (modMode 'scale')
instrument   -> GainPan.audio0
```

The hold keeps the velocity for the whole note and the amp envelope decides the
length.

**`Automation` lane `t` is 0..1 across the song, not in bars.**  Changing
`project.length` moves every existing breakpoint — going 160 → 224 bars turns
bar 32 into bar 44.8.  Rescale every `t` by `old/new` before adding anything, or
better, author lanes in bars and divide at the end.

**`Automation` has 16 outputs.**  When they are all wired, more targets need a
second `Automation` component.

**A modulation depth lives on the inner leaf.**  A wire into a compound
resolves through to the leaf, and that is where `value` and `mod` are read — not
on the compound's external port.

**`MixPan`'s pan law is `(1-|pan|)²`** on the far channel, so pan 0.5 is 12 dB
down over there.  Anything past ~0.3 reads as hard-panned.

**`PhaseGen` resets phase to 0 on a gate edge**, so a sine starts at zero
amplitude and ramps a quarter cycle before it peaks — 5.4 ms at 46 Hz, which is
most of a kick's transient.  Feed a constant 0.25 into `pm` for an immediate
excursion.

**`x/0` is `Infinity`, not `NaN`**, and accumulators latch it.  The output
stage's backstop stops playback and names the component; trust it.

**Set faders from a probe survey, not intuition.**  Isolated instrument RMS at
unity spanned 38 dB across `obsidian`'s thirteen parts.  Faders picked by ear
put the leads 20 dB under the drums.  Render each instrument alone, measure,
then set the strip.

## The kick

The single thing that most decides whether a psytrance track works.

Targets (sourced): fundamental **50–70 Hz**, body **80–150 ms**, sub tail
**150–250 ms**.  `obsidian-2` ended up at 45.6 Hz, deliberately lower and
darker.

### Your envelope is your EQ

In a sine-sweep kick the oscillator is at a different frequency every
millisecond, so **the amp level at each instant decides how much energy that
frequency gets**.  A monotonically decaying envelope is therefore loudest
around 250 Hz and starves the fundamental.  That reads as a weak, boxy kick —
and no amount of EQ fixes it, because the energy was never generated.

The right shape is a **fish-tail**: a transient, a *dip* while the sweep crosses
100–300 Hz, then the body **ballooning** once it settles on the fundamental.
`obsidian`'s kick amp curve, on a `1/4` timebase (one beat = 400 ms at 150 BPM):

```
   0.0 ms   1.000    transient
   7.2 ms   0.625    dip -- the sweep is passing through the boxy region
  13.2 ms   0.564    bottom
  18.3 ms   0.620
  23.2 ms   0.950    balloon
  33.1 ms   0.994    body, now on the fundamental
 262.5 ms   0.125
 325.0 ms   0.000
```

Its pitch curve (`1/16`, 100 ms) falls `1.0 -> 0.53` by 4.7 ms and is
effectively done by 50 ms, so the dip and the sweep line up on purpose.

Those milliseconds are **at 150 BPM only**.  A `Curve` on a musical timebase
spans a note value, not a duration, so a kick tuned at 150 BPM stretches by 15%
when the song moves to 131 — the dip lands at 8.3 ms instead of 7.2, and the
tail runs 372 ms instead of 325.  Retune the kick after moving the tempo, or
author its envelopes against a fixed timebase.

An earlier version of this kick was rejected as "too narrow — it doesn't allow
much sound to come through."  That was exactly this problem.

### Layer it

One oscillator cannot cover 50–150 Hz.  The sweep spends ~5 ms in the
90–150 Hz band against ~200 ms on the fundamental — a ~16 dB deficit that no
envelope shape repairs.  `obsidian`'s kick is three layers into a `MixPan4`:

| layer | build | gain |
|---|---|---|
| sub | 45.6 Hz sine, pitch curve into `FreqKnob.freq`, fish-tail `Curve` amp | 0 dB |
| punch | 48.1 Hz sine, short ADSR (0.4 ms / 70 ms), `tube` Shaper at 7 | +6 dB |
| click | white noise, ADSR (0.2 ms / 18 ms), `hp12` at 807 Hz | +7 dB |

The punch layer sits nearly at the sub's pitch on purpose, so the two thicken
rather than beat.  `Mixer` has no gain inputs — use `MixPan4` when layers need
individual levels.

## The bass, and its relationship to the kick

Sourced starting points: high-pass at ~90 Hz (24 dB/oct), low-pass 400–700 Hz,
sustain 0.  `obsidian-2` deviates from all three — no high-pass, low-pass at
239 Hz, sustain 0.104 with a 1.84 s decay — and works.  Treat the numbers as a
starting point and the *principle* as the rule.

**A continuous sub under the bass is almost always wrong.**  Two sources in
40–70 Hz guarantees phase problems.  Built anyway, it produced a **−25 dB
cancellation null 42 ms into every beat**: the kick's pitch sweep accrues phase
and arrives 163–172° out of phase with the constant-pitch sub exactly where the
two crossed in level.  Inverting the kick's start phase fixed it; deleting the
sub layer fixed it better.

**Check for this explicitly.**  Render kick and bass as isolated probes, then
measure per-band level through the beat.  A cancellation null does not show up
in an average spectrum at all.

**Structure that worked** (`obsidian`'s bass, wavetable phase modulation):

```
glide Curve -> FreqKnob 92.5 Hz -> saw osc        \
                                -> Wavetable      -- index swept per note by a
                                   * pm depth        Curve, driving osc.pm
                                -> sine at 2x (Ratio) /
  both -> MixPan4 (-2.6 / -8.2) -> sigmoid Shaper -> lp24 240 Hz, res 2.4,
  drive 1.7 -> ADSR -> GainPan (velocity)
```

A wavetable driving `pm` on a saw is what makes it sound like psytrance rather
than a filtered saw.  `pm` adds to normalized phase, so `pm = 1.0` is one whole
cycle — useful depths are small.

## Spectral space

Decide who owns what before authoring, and check it after.

| band | owner |
|---|---|
| 40–70 Hz | kick fundamental, alone |
| 70–150 Hz | kick body; bass only above ~90 Hz |
| 150–400 Hz | bass, mono |
| 400 Hz–2 kHz | acid, leads, perc bodies |
| 2–8 kHz | hats, ride, zap, clap transients |
| 8 kHz+ | air, noise sweeps |

Keep everything below ~400 Hz mono; that matched the reference track's measured
stereo profile and is standard practice.

**Contrast is impact.**  Optimising low-end *continuity* is anti-correlated with
punch — a kick loud enough to flatten the 1/3-octave curve punches a hole
between the notes.  `obsidian`'s low end sits under −12 dB for 67% of the beat
where the reference sits there only 4% of the time, and it is the more
aggressive of the two.  Do not chase that number.

**Do not add a bus compressor to fix the low end.**  One with a 25 ms attack
against a 46 Hz fundamental (21.6 ms period) tracks the waveform instead of the
level and ate 5–6 dB out of 63–125 Hz.  Side-chaining off a high-passed detector
just moved the damage into the mids.  It was removed entirely.

## Arrangement

Sections are 8, 16 or 32 bars, never odd.  **Every 8 bars a minor change, every
16 a bigger shift, every 32 a boundary** — a 24-bar section still has to evolve
three times.  Cap a main drop at 32–64 bars.  Let a breakdown peak at ~80%
density so the drop has somewhere to go.  A second drop feels bigger from
**one** new element, not five.

`obsidian-3`, 224 bars at 150 BPM (5:58):

```
  0- 31 intro      64- 71 break 1     112-127 main C      152-175 main D
 32- 47 drop A     72- 87 main B      128-143 peak C      176-191 bridge
 48- 63 drop A2    88-103 peak B      144-151 break 3     192-207 last drop
                                                          208-223 outro
```

### Tease before you enter

Introduce an element **quiet and/or filtered 2–16 bars before its real entry**,
so nothing arrives as a surprise.  Filter automation is the better half of this:
open a lowpass to bring something in, rather than only raising its level.
Foreshadow with a *related* fragment rather than the actual theme.

`obsidian-3` teases every first appearance 8–28 dB below its entry — the kick
ghosted from bar 28 at −26 dB, the acid from bar 40 at −24 dB **with its filter
shut**, so it is heard as a muffled shape eight bars early.

### Ramp what sustains, step what hits

This is where "rough transitions" actually come from.  In `obsidian-2` almost
every lane changed with a step pair (`32.0:0.00  32.0:1.00`), including the
pads: the drone jumped 0.61 → 1.00 in one sample at every section boundary.

- **Sustained** parts (pads, drones, the master filter) must ramp — 1–2 bars.
- **Rhythm** parts should step at drop downbeats.  That is the punch, and
  softening it is a mistake.
- Give a release, not a chop, going *into* a break — a quarter-bar ramp, so a
  bass with a 1.8 s decay rings out instead of being cut off.
- A filter that opened for a riser should **settle** over half a bar after the
  drop, not slam shut on the downbeat.

### The gap

Kill everything for **1–2 beats** before a drop downbeat.  The single most
effective transition trick there is: the drop punches instead of nudging, and
the reverb tail breathing in the hole is what sells it.  Dip pads rather than
cutting them — a pad going silent for two beats is a hole, and the tail is
supposed to be filling it.  Measured contrast across `obsidian-3`'s five drops:
**30–35 dB**.

Other transitions worth having: density acceleration (1/8 → 1/16 → 1/32 hats
over the last four bars of a build), a riser into every drop with an impact on
the drop itself, a sub drop sliding down two octaves in the last two bars,
master-filter sweeps, and reverb sends dry in drops / wet in breakdowns.

### Leave headroom to climb into

An arrangement is visible in **per-bar spectral centroid**, not RMS — every drop
in `obsidian-3` is within 0.4 dB of every other, while their opening bars span
1762 Hz (drop A) to 4835 Hz (the last drop).  That makes it easy to leave a
section flat: the first version of the
24-bar main D ran at a constant ~4800 Hz because it started exactly where the
previous peak ended and had nowhere left to go.  **A section needs headroom
below it.**  Settle the filters lower after the riser, then climb in 8-bar
steps.

### Outro

Mirror the intro in reverse over 16–64 bars: leads out, then percussion, then
the bass filters down and out, then hats, kick last, pads rising underneath.
**End on a downbeat with a clean cut, not a fade** — a fade is useless in a
beatgridded DJ set.  Ramp only the pads over the final half bar, to avoid a
click rather than to fade.

`obsidian-3`'s 16-bar outro measures a centroid fall of 4975 → 705 Hz.  Its RMS
falls only 2.5 dB, because the kick dominates it — that is correct.  **The outro
thins before it quiets.**

## Verification

Drive the engine from `test/lib/harness.js`.  To inspect one bar, set
`eng.beat = (bar-1)*4`, settle a bar so the previous position's reverb tail is
not what you measure, then read each lane's `outputs.env[0]` and each bus's
`outputs.audio`.  For a whole song, render to WAV and analyse offline.

Worth measuring, per song:

- **Per-bar RMS and spectral centroid** across every bar.  Every section should
  differ from its neighbours; no two breakdowns identical.
- **Gap contrast** — the last half bar before each drop against the bar after.
- **Outro descent** — monotonic in centroid; level need not follow.
- **Isolated kick and bass probes**, per-band through the beat, for
  cancellation nulls.
- **0 clipped samples, DC below ~0.001, no NaN**, and peak with headroom.
  56-bar test renders hid 25,186 clipped samples that only appeared in a full
  render.

### Measurement traps

Four of these produced confidently wrong conclusions.

**Never analyse a clipped render.**  Probes rendered at 0 dB headroom clipped at
full scale, manufactured harmonics, and reported a low end as correct when it
was not.  Render probes at `headroom: -14, softClip: false`.

**Use zero-phase filters for envelope timing.**  A causal 30–90 Hz bandpass has
~20 ms group delay, which reads as a slow attack — it nearly caused a "fix" to a
kick that already peaked at 10 ms.  Use `sosfiltfilt`, and `output='sos'`
throughout: `butter` + `lfilter` on a narrow bandpass is numerically unstable
enough to report zero onsets.

**Average spectrum and beat-to-beat continuity pull in opposite directions.**
Tuned separately, each was traded away twice, and the bands-off count went
5 → 11 → 8.  Print both in one script.

**A tease cannot be measured acoustically in a full mix.**  Every band-limited
reading of a teased part came back 1–3 dB from its real entry, because the hats
and kick swamp the band — one read as *louder* than its own entry.  A strip gain
is arithmetic; read the automation lane and convert to dB.  Pick the oracle that
can actually answer the question.

## Working from a reference track

Measure it, don't imitate it by ear.  Extract BPM and grid phase, key, per-bar
RMS and centroid arc, 1/3-octave average spectrum, per-band stereo width, and
the low-end envelope over one beat.  Then design instruments to hit those
numbers — `obsidian`'s brief was explicitly *don't sample it*.

Two honest caveats.  Normalise both tracks to their own 50 Hz before comparing
1/3-octave curves, or master level differences dominate.  And a reference is a
target, not a scoring function: 13 of `obsidian-3`'s 20 third-octave bands sit
more than 4 dB from the reference, and it is the more aggressive track for some
of those differences.

## Checklist

```
[ ] faders set from isolated-instrument probes, not by ear
[ ] every level, velocity and lane value authored in dB and converted
[ ] every VCA is a GainPan, not a Math 'x'
[ ] every BeatSeq velocity goes through a SampleHold
[ ] kick amp envelope is a fish-tail, not a decay
[ ] kick is layered (sub / punch / click)
[ ] nothing but the kick below 70 Hz
[ ] kick+bass probed for cancellation nulls through the beat
[ ] everything below 400 Hz is mono
[ ] sections are 8/16/32 bars and change every 8
[ ] every first appearance teased 8+ dB down, filtered, bars early
[ ] pads and filters ramp; drums step
[ ] a 1-2 beat gap before every drop downbeat
[ ] each section has centroid headroom above it
[ ] outro mirrors the intro and ends on a clean cut
[ ] full-length render: 0 clipped, no NaN, DC ~0
```
