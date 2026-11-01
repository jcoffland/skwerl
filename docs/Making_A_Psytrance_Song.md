# Making a Psytrance Song

What a psytrance track is made of, and how to build one in Skwerl: author it
as a generator script, render it offline, measure it, then hand it over.

## The genre

**Tempo.**  Usually 130–150 BPM; some styles go as low as 120 or as high as
220.  **Subgenres** include Goa, progressive, full-on, dark, hi-tech and
forest, and festivals sort them by time of day (morning, afternoon, night).
Any firm statement about which is which will be disputed.

**Kick.**  Usually four to the floor, a 1/16 to 1/8 note long, the longer one
overlapping the first bass note.  Vary the pattern now and then.  Its pitch
falls from high to the target note; its level starts high for the click, dips
to mask the boxy midrange, swells back and tails off.  The dip has to line up
with the pitch sweep to work.

**Bass.**  Usually a rolling pattern: the kick then three 1/16 bass notes, the
first held down so it does not fight the kick's tail.  Or an offbeat bass, one
note halfway between kicks.  A repetitive low end under a constantly moving
top end is the style.  Where kick and bass overlap, their phases must not
cancel (see below).

**Leads and squelches.**  Fast arpeggios, wet liquid chirps, acid.

**FX and textures.**  One-shots, risers, downlifters, glitch fills, pads,
drones.  Spoken samples -- sci-fi, lectures, psychology, physics, altered
states -- are common.

**Arrangement.**  The basic form is intro, part 1, break, part 2, outro, built
from repeating 16-bar phrases.

**Processing and mix.**  Delays, echoes, reverbs and stereo effects are used
heavily but kept clean.  The low end is mono and the top end wide; sounds in
the same range, the low end above all, are arranged in time so they do not
step on each other.  Every part should be audible, with the kick and the lead
standing out.

## Method

Write the song as a **generator script** in `tools/`, render it **offline** in
the Node harness, and **measure** it.  A browser cannot be the loop: the
harness renders faster than real time single-threaded, which is fast enough to
change one number and re-measure and far too slow to mix by ear.  A generator
also takes every component config from `AudioComponent.getConfig()`, so it
matches the current schema.

Once the human has edited the file, **patch it, never regenerate it**: write a
script that loads the file, changes only the parts you own, and writes it back,
then diff it component by component.

`tools/psykit.js` is the shared machinery -- graph helpers, the Lanes builders
(`lanesComp`, `noteClip`, `curveClip`), presets (`nesData` inline, `pm6Data` by
reference), the survey `render`, and the layout (`place`, `checkLayout`).
`tools/MakeCartridge.js` is the generator to copy.  Run `test/build.sh` first;
the harness is `test/lib/harness.js`.

**Lay the graph out as the front end keeps it**: `layout: {x, y, width,
height}`, each component at its face's real size, grown with its strips (a
20-strip Console is 21 cells wide).  `place()` asks `engine/faces.js` for that
size and `checkLayout()` throws on any overlap.  Pack it so the whole project
fits one screen: the Lanes on the left, one row per part (the instrument, then
its inserts, touching), the mix to the right, the sends and notes under the
Console.

## Engine facts

Get any of these wrong and the song is quietly broken.

**A gain port is linear in dB.**  `{min: -60, max: 20, rest: -60}` with
`modMode: 'scale'` gives

```
dB = -60 + x * (fader + 60)        =>   x = (wanted_dB + 60) / (fader + 60)
```

A lane or velocity at 0.5 is −30 dB, not half.  Write every level in dB and
convert last.

**Arrange on one `Lanes`.**  It holds up to 256 lanes, and a lane carries note
clips and curve clips alike.  Clips are placed in bars (`at`, `len`); a note
clip's notes and its `play.from` are in beats, and `play.bars` is how often it
repeats.

- A lane reads 0 where it has no clip, so a level or filter lane is one curve
  clip over the whole song.
- A Lanes loops past its last clip, so every clip ends by the song's end.
- Put a part's note clips only where its level lane is up, split where its
  pattern changes, so the Lanes reads as the arrangement.

**A curve lane into a port with no `mod` is raw**: the port's own units,
clamped to its range -- Hz into a cutoff, 0..1 into a `bank`.  A level lane goes
on a fader in `scale`, so the fader still trims it.  A `scale` lane cannot go
above its fader, so set the fader to the loudest the lane asks for.  Check
every lane target's mode before writing a breakpoint: a lane written in the
wrong units clamps to one end of the range and stays there, silently.

**An input with no default is a wire, not a value.**  Setting
`inputs.pm = {value: 0.5}` on a port declared without a `default` -- the
library `Oscillator`'s `pm`, for one -- does nothing.  Wire a constant into it.

**`StereoWidener` at width 2 is pure side**: the mid is multiplied by
`2 - width`, so at 2 a part vanishes in a mono fold-down.

**A Console has no sends.**  Send each part into a `MixPan` per bus, with the
bus effect after it at `mix: 1`.  A post-fader send is its own lane: the part's
level, plus the bus's timeline, plus the part's offset.  A *throw* is that lane
pushed up for the notes before a gap.

**Every VCA is a `MixPan`.**  `Math` with op `x` is a signal node and collapses
an instrument to mono.

**A `BeatSeq` velocity lasts only its own step**, which cuts off any envelope
longer than a step.  Hold it:

```
BeatSeq.vel -> SampleHold.signal (smooth 0, gated by the same gate)
SampleHold  -> MixPan.gain0      (modMode 'scale')
instrument  -> MixPan.audio0
```

**`getConfig()` builds a grown component's strip 0 and its spare only.**  Copy
strip 0's ports out (`growStrips`) before setting a later strip's values.

**The harness resolves no `disk:` media.**  NES presets go in inline, as the
panel keeps them.  A PM-6 holds its banks by reference, so a render needs the
presets laid beside them; psykit's `render` does it.  `scripts/SongReport.js`
and `scripts/PartProbe.js` do not yet, and render PM-6 parts silent.

**Polyphony costs downstream.**  A note lane's instrument is 16 slots wide.
The engine puts its own Voice Sum in front of a linear component whose output
is summed anyway (`VoiceDomains.sums`), so the Console, sends and bus effects
run once.  A nonlinear insert -- a Moog, a Bit Crusher, a Shaper -- stays per
voice, and so does whatever feeds it.  Use one only where it must be per note,
and measure each part's cost alone: a render slower than real time will not
play.

**A modulation depth lives on the inner leaf**, not on a compound's external
port.

**`MixPan`'s pan law is `(1-|pan|)²`** on the far channel: pan 0.5 is 12 dB
down there, and anything past ~0.3 reads as hard-panned.

**`PhaseGen` resets phase to 0 on a gate edge**, so a sine kick starts at zero
and ramps a quarter cycle (5.4 ms at 46 Hz).  A constant 0.25 into `pm` starts
it at its peak.

**`x/0` is `Infinity`, not `NaN`**, and accumulators latch it.  The output
stage stops playback and names the component.

**Set faders from a survey.**  Render each part alone, measure its RMS, and set
its fader to hit a target relative to the kick; then trim everything together
to a bus peak.  Isolated parts at unity can span 38 dB.  The output stage trims
by `headroom` and soft-clips, so aim the bus `headroom` hotter than the file.
Target a part that carries a section alone -- intro crickets, an ambient
break -- at its level THERE, and let its lane take it down in the drops;
targeted from the drops, it leaves its own section 20+ dB too quiet.

## Choosing presets

Library names say little ("Pulse 01" to "Pulse 68").  Render one note of every
candidate and measure: level, attack, length, spectral centroid early and late,
the share under 150 Hz, and the strongest bin.  Then read its sequences for
what the numbers miss: a looping pitch sequence is a vibrato, a rising volume a
swell.

- **The strongest bin is not always the fundamental.**  Many PM-6 kicks and
  basses put their energy an octave or more under the note played.
- **A PM-6 kick is a pitch sweep tuned by key.**  Track its pitch through time
  and pick the key that puts the body at 50–70 Hz around 100 ms.  Its release
  can be slower than its decay, so a shorter note can ring longer.
- **The NES has no sub.**  The triangle is 4-bit and the noise unpitched; put
  PM-6 under the low end and NES parts an octave or more above it.
- **An NES note ends at key-up**: hold a sound effect as long as it runs.
- **Sound effects, drums and many leads play a fixed arp**, so the note is
  ignored.
- **The noise channel has 16 rates**, wrapping every 16 notes
  (`(n & 15) ^ 15`): a riser climbs notes 48 to 63.

## The kick

Targets: fundamental **50–70 Hz**, body **80–150 ms**, sub tail **150–250 ms**.

**The envelope is the EQ.**  In a swept kick the oscillator is at a different
frequency every millisecond, so the level at each instant decides how much
energy that frequency gets.  A plain decay is loudest around 250 Hz and
starves the fundamental -- a weak, boxy kick no EQ can fix.  Use a
**fish-tail**: a transient, a dip while the sweep crosses 100–300 Hz, then the
body swelling once it reaches the fundamental.  A working amp curve on a `1/4`
timebase at 150 BPM:

```
   0.0 ms   1.000    transient
   7.2 ms   0.625    dip -- the sweep crossing the boxy region
  13.2 ms   0.564    bottom
  23.2 ms   0.950    swell
  33.1 ms   0.994    body, on the fundamental
 262.5 ms   0.125
 325.0 ms   0.000
```

with a pitch curve (`1/16`) falling `1.0 -> 0.53` by 4.7 ms and done by 50 ms.
A curve on a musical timebase stretches with the tempo, so retune the kick
after a tempo change or author it on a fixed timebase.

**Layer it.**  One sweep spends ~5 ms in 90–150 Hz against ~200 ms on the
fundamental, ~16 dB short.  Three layers into a `MixPan`:

| layer | build | gain |
|---|---|---|
| sub | sine, pitch curve into `FreqKnob.freq`, fish-tail amp | 0 dB |
| punch | sine near the sub's pitch, short ADSR, `tube` Shaper | +6 dB |
| click | white noise, ADSR 0.2/18 ms, `hp12` ~800 Hz | +7 dB |

A tuned PM-6 kick with a high-passed NES click on top also works.

## The bass and the kick

Starting points: high-pass ~90 Hz, low-pass 400–700 Hz, sustain 0 -- treat
them as a start and the principle as the rule.

**No continuous sub under the bass.**  Two sources in 40–70 Hz cancel: the
kick's sweep drifts in and out of phase with a fixed-pitch sub and leaves a
deep null where they cross in level.

**Probe for nulls.**  Render the kick and bass alone, band-pass 30–150 Hz with
a zero-phase filter, and compare the pair against the power sum of the two in
5 ms windows through the beat.  A few dB where they cross is fine; a null is
not.  Try the bass inverted, and try the kick's key: moving it onto the root
can move its tail out of the bass's way more than any phase change.

**A wavetable driving `pm` on a saw** is what makes a bass sound like
psytrance rather than a filtered saw.  `pm` is in cycles, so useful depths are
small.

**Or split the bass**: heavy processing muddies a sub, so do not process the
sub.  One note source plays two parts:

| part | build | band |
|---|---|---|
| sub | clean, little or no processing | 40–120 Hz, alone |
| growl | two sines a prime harmonic apart (the 7th) through one saturator, then phaser and comb | above ~110 Hz, `hp24` |

Two sines through one nonlinearity intermodulate: their sum and difference
tones belong to neither, which is the growl.  A prime interval puts those
products off the harmonic series, so they read as tone rather than as another
octave.

**Tune the kick against the bass.**  A kick still ringing at one pitch when
the bass's first sixteenth starts a fourth away beats against it, a few dB
lost every beat.  On the root the two agree.

## Building instruments

**A bell from a string.**  `StringModel` with `stiff` high enough that its
partials stop reading as one pitch (0.8), struck at `pos` 0.5 so every even
partial is nulled, as a bar struck in the middle is.  A lane walking `stiff`
0.3 → 0.8 turns a marimba into a bell over the track.

**A feedback instrument** -- an amplifier patched back into a string -- sustains
because it really is driven:

- The engine gives a feedback wire one block of delay (2.7 ms at 48 kHz),
  comparable to a string's period, so which partial comes back in phase changes
  with the note.  A narrow band-pass in the loop makes some notes scream and
  their neighbours fall silent (53 dB apart); widen it (`res` ~0.7) and the
  loop finds a partial on every note.
- A `tanh` amplifier bounds the limit cycle, so nothing runs away.
- Ride the loop gain on an envelope with a slow attack so a note blooms, and
  check it STOPS: render notes then bars of nothing and expect silence.
- Calibrate the loop gain by measurement, note by note.
- **A resonance inside the loop is a second oscillator** bidding for the gain.
  A pickup rising 6 dB/oct into its resonance, with nothing in the loop falling
  faster, locks the extremes of the range onto that resonance: a fixed shriek
  whose level and envelope look perfectly healthy.  Put a cabinet low-pass that
  falls faster than the pickup rises (`lp24` ~2.2 kHz), and measure the peak
  frequency of each note's sustain against its fundamental.
- **A string loop has a pole at DC**: an asymmetric pickup's offset goes round
  and grows.  An amplifier's input coupling fixes it -- `hp12` at ~45 Hz before
  the amplifier.

**A 20 Hz high-pass on the master** removes the DC every asymmetric saturator
leaves behind; nothing else downstream does.

**A curve in `loop` mode freezes where its gate dropped.**  Gated by the note,
a pitch or wing shape stops mid-way at note-off and the release becomes one
steady tone.  Gate shapes from the amplitude envelope instead (its gate is
`0 < level`), so they run until the release reaches zero.

**A crash lasts as long as its release.**  With `sustain: 0` and a one-step
gate, the decay never runs: the gate falls and the envelope jumps to release.
Put the length in `release`.

## Spectral space

Decide who owns what before writing, and check it after.

| band | owner |
|---|---|
| 40–70 Hz | kick fundamental, alone |
| 70–150 Hz | kick body; bass only above ~90 Hz |
| 150–400 Hz | bass, mono |
| 400 Hz–2 kHz | acid, leads, perc bodies |
| 2–8 kHz | hats, ride, zaps, clap transients |
| 8 kHz+ | air, noise sweeps |

Keep everything under ~400 Hz mono.

**Contrast is impact.**  A low end loud enough to be continuous fills the hole
between kicks that makes them punch; do not chase continuity.

**No bus compressor on the low end.**  A 25 ms attack against a 46 Hz
fundamental tracks the waveform instead of the level and eats 63–125 Hz.

## Arrangement

Sections are 8, 16 or 32 bars.  **Every 8 bars a small change, every 16 a
bigger one, every 32 a boundary.**  Cap a drop at 32–64 bars.  Let a break peak
at ~80% density so the drop has somewhere to go, and make a later drop bigger
with one new element, not five.

**Let themes move.**  Two or three themes, each passed between instruments: a
hook on a bell in the break taken over by the acid in the next drop, at the
very bar the bell's lane shuts.  A theme that changes hands carries the song
further than a new one.

**Tease before an entry.**  Bring an element in 2–16 bars early, 8+ dB down and
filtered shut, so it is heard as a muffled shape first.  Opening a filter
brings a part in better than raising its level.

**Ramp what sustains, step what hits.**  Pads, drones and filters ramp over 1–2
bars; drums step on the drop downbeat.  Going into a break, release over a
quarter bar rather than chop.  A filter opened by a riser settles over half a
bar after the drop rather than slamming shut.

**The gap.**  Take the floor out for 1–2 beats before a drop -- kick, bass, lead
-- and **fill the hole**; a gap where everything stops sounds broken.  Aim for
the gap 4–8 dB under the bar after it:

- **one beat**: the hats keep going, a tom fill runs down onto the drop, and
  the last notes of a lead or the acid are thrown into the echo;
- **two beats**: the snare roll and riser run through to the downbeat, and a
  single note is thrown into the reverb as the floor goes.

Dip pads rather than cutting them.  A sustained lead driven by its own
feedback does not decay, so a dip of a few dB leaves it filling the gap; cut
it deeper (10–18 dB) or out.

**Vary the transitions.**  A flat table of gap contrasts means every drop
arrives the same way.  Use each kind at most twice and never twice running:

- a riser swelling straight through a two-beat gap;
- a **release**: a quarter-bar ramp into a break so the bass rings out;
- **no gap**: a fill accelerates and the master filter slams open on the
  downbeat;
- one beat and a crash;
- a **tape stop**: the bass pitch falls two octaves over two bars into half
  time;
- **no event**: the rebuild grows out of the bridge;
- a **cold cut** to one element for two bars, a false floor;
- a **reverse swell**: the riser peaks into the hole and is cut an eighth of a
  bar before the downbeat;
- a riser that is not a noise sweep -- an instrument's own rate sped up on a
  lane.

**Breaks keep a pulse**: a shaker or quiet hats, the acid with its filter shut,
an arp on the echo.  Reverb sends are dry in drops and wet in breaks.

**Leave room to climb.**  An arrangement shows in per-bar spectral centroid,
not RMS -- drops land within a fraction of a dB of each other.  A drop that
starts fully open has nowhere to go.  Run a master low-pass on a lane: land
each drop where its riser left it, settle over half a bar to 4–7 kHz, and open
in 8-bar steps.

**Intro.**  An intro of atmosphere alone sits ~20 dB under the drops.  Ghost
the kick in under a closed filter from early on.

**Sound effects.**  A sound the listener recognises marks a boundary better
than new material: the song's first downbeat, the start of a break, under a
riser, the outro.  Several can share one instrument as banks, with a curve lane
on `bank` choosing the next a few bars ahead.  Make each one **heard**: give it
the bar to itself, keep the master filter open over it, and throw it into the
echo with the feedback raised on a lane until it rings for a few seconds.

**Other transitions**: hats accelerating 1/8 → 1/16 → 1/32 over the last bars of
a build, a riser into every drop with an impact on the downbeat, a sub drop
sliding down two octaves, master-filter sweeps.

**Outro.**  Mirror the intro: leads out, then percussion, the bass filtered down
and out, then hats, the kick last, pads rising underneath.  **End on a downbeat
with a clean cut**, ramping only the pads over the last half bar to avoid a
click.  An outro thins before it quiets: its centroid falls steadily while its
level, carried by the kick, barely does.

## Verification

Render the whole song through the output stage and measure:

- **Per-bar RMS, spectral centroid and side/mid**, grouped by 8.  Neighbouring
  sections should differ; drops should climb.
- **Gap contrast**: the gap against the bar after it.
- **Outro descent**: centroid falling steadily.
- **Kick and bass alone** for nulls through the beat.
- **0 clipped samples, DC under ~0.001, no NaN**, peak about −1 dBFS -- in a
  full-length render, since short renders hide clipping.
- **Cost**: the render faster than real time, and each part's share.
- **Each sound effect alone in place**: its centroid and length match its own
  preview, which shows the right bank played and nothing cut it short.

`scripts/SongReport.js` and `scripts/PartProbe.js` do most of this:

```
node scripts/SongReport.js song.skwerl --group 8 --outro 240 \
  --gaps 32:2,48:1,96:1 --wav song.wav
node scripts/PartProbe.js song.skwerl kick,bass --null --from 208 \
  --chain comp,dcb
```

`--chain` names what stands between a part and the output beyond the master
path; leave any of it out and the probe reads a working part as silent.  To
inspect one bar by hand, set `eng.beat` and settle a bar first so the last
position's reverb is not what you measure.

### Measurement traps

- **A sweep whose results are all identical proves nothing** about the
  parameter: check the knob moved before believing what it did.
- **A centroid of 0 at a level above −50 dB** means the part is anti-phase, not
  silent.
- **The obvious numbers can all be healthy while a part is wrong**: level,
  crest, spectrum and centroid looked right for a stuck limit cycle and a
  frozen release.  Pick the measurement that can answer the question -- the
  sustain's peak frequency over its fundamental, a shape still moving after
  note-off -- and listen.
- **Never analyse a clipped render.**  Probe at `headroom: -14, softClip:
  false`, at the bus.
- **Use zero-phase filters for envelope timing.**  A causal 30–90 Hz band-pass
  has ~20 ms of delay that reads as a slow attack.
- **Print average spectrum and beat-to-beat continuity together**; tuned
  separately, each trades the other away.
- **A settle bar swallows a hit**: psykit's `render` and `PartProbe` render a
  bar before they measure (psykit's not from bar 0), so a one-shot on the
  starting downbeat reads as silence.  Start from the bar before it.
- **A poly Meter reads low** (its voices' RMS scaled by 1/√width); a collapsed
  one reads the true sum.
- **A tease cannot be measured in a full mix**: the hats and kick swamp the
  band.  Read the lane and convert it to dB.

## Working from a reference track

Measure it rather than imitate it: BPM and grid phase, key, per-bar RMS and
centroid, 1/3-octave average spectrum, per-band stereo width, and the low-end
envelope through one beat.  Normalise both tracks at 50 Hz before comparing
spectra.  Treat the reference as a target, not a score.

## Checklist

```
[ ] presets chosen by a survey, not by name
[ ] faders set from a survey of each part alone
[ ] every level, velocity and lane value written in dB and converted
[ ] every VCA a MixPan; every BeatSeq velocity through a SampleHold
[ ] kick: a fish-tail envelope, layered or a tuned PM-6, 50-70 Hz body
[ ] nothing but the kick below 70 Hz; everything below 400 Hz mono
[ ] kick+bass probed for nulls through the beat
[ ] sections of 8/16/32 bars, changing every 8
[ ] every first appearance teased, filtered, bars early
[ ] pads and filters ramp; drums step
[ ] a 1-2 beat gap before every drop, and something filling it
[ ] a pulse in every break
[ ] every drop climbs; nothing starts fully open
[ ] sound effects at boundaries, each one heard
[ ] outro mirrors the intro and ends on a clean cut
[ ] every lane target's mode checked before writing it
[ ] transitions varied, none used twice running
[ ] a 20 Hz high-pass on the master; a feedback instrument that stops
[ ] full-length render: 0 clipped, no NaN, DC ~0
[ ] the render faster than real time
[ ] every component at its real size, none overlapping, packed
```
