# Audio Engine Architecture

What the engine core costs, what was changed, and what is left.  Every number
here was measured rather than estimated, and the harness that measures it is
checked in under `test/` -- see "What Was Done".

## Measurement Basis

48 kHz, 128-frame blocks, 4 active voices of 8, `_CHS_` = 2.  Node 20 / V8 on a
Ryzen 9 5950X.  **"% core"** is the fraction of one core needed to keep up with
realtime -- 100% means the block takes exactly as long as the audio it produces.
Absolute figures differ in the browser; the ratios are what matter.

Two caveats on reading these.  A patch of 20 components is on the heavy side of
what the example projects hold (5-25 components), so per-instance figures are
the useful ones.  And V8's numbers move with the surrounding code, so treat
anything under ~0.1% core as noise.

## Where the Time Actually Goes

| | % core | basis |
|---|---|---|
| **`FilterSVF` lp12, drive at default** | **2.14% each** | 42.9% for 20 |
| `FilterSVF` lp24 (2 sections) | 2.28% each | |
| `FilterSVF` bell/shelf (`processEQ`) | 0.76% each | |
| **Modulated log signal port** | **0.64% each** | 12.8% for 20 |
| Oscillator `Math.sin` per sample | 0.36% each | |
| Modulated linear signal port | 0.16% each | |
| Unmodulated port (clamp only) | 0.06% each | |
| `_acc` buffer copies | 0.79% | whole 20-comp patch |
| `ctx.debug` NaN scan | 0.27% | whole patch |
| `Object.entries(ins)` per comp/block | 0.17% | whole patch |
| DFS + `new Set` per block | 0.04% | whole patch |
| 4 active voices vs 1 | 4x | multiplier on all of it |

The shape of this is the headline: **the DSP components dominate, and one
component dominates them.** A single `FilterSVF` costs more than the entire
engine's per-block bookkeeping -- graph walk, port marshalling, buffer copies
and debug checks combined.  Six of them and the patch is at 13% of a core.

Two specific findings account for most of the waste.

### `SVF` computes a saturator it throws away

[`SVF.process`](../src/algo/SVF.js) runs the 2x-oversampled drive stage
unconditionally, then crossfades it in by `wgt = min(1, max(0, drive - 1))`:

```js
const a   = Math.tanh(mid * this.drive)
const b   = Math.tanh(dry * this.drive)
const wet = (a + this.sPrev[ch]) * 0.5
output[ch][i] = dry + (wet - dry) * wgt
```

At the default `drive = 1`, `wgt` is 0 -- so four `Math.tanh` per sample (two
per channel) are computed and multiplied by nothing.  Skipping the block when
`wgt` is 0 is **1.99x faster with bit-identical output** (max diff 0.0 over a
50-block run).  Since `drive` is smoothed per sample, `wgt` lifts off zero
gradually, and carrying `zPrev`/`sPrev` forward as `dry` across the guard keeps
the transition continuous: a 1 -> 4 -> 1 drive sweep deviates from the current
code by at most 6.3e-5 (~-84 dB) and shows no discontinuity.

Left alone for now: `Math.tan` per sample (3.3% for 20 filters) and
`processEQ`'s per-sample `cos`/`sin`/`pow`/`sqrt`.  Both are coefficient
recomputation driven by the per-sample parameter smoothing, and cutting them to
per-block would change the sound under fast FM -- which the code comments call
out as deliberate ("short = FM-ready").  That is a sound-design decision, not a
free win.

### `BufferEngine._scale` re-decides per sample what changes per edit

[`_accSignal`](../src/engine/BufferEngine.js) calls `_scale(x, cfg)` for every
sample of every modulated port.  `_scale` then re-runs, per sample, a chain of
decisions that only change when the user edits something: the
`cfg.mod == undefined` test, the `cfg.scale == 'log'` string compare, two
cache-validity checks, and roughly eight property loads off `cfg`.

Hoisting that into a specialized closure built once per port per block is
**2.3x on the log path, 3.1x on linear, 2.3x on clamp -- all bit-identical**
(max deviation exactly 0).  Fully inlining the scaler math as well reaches 5.8x,
which is what the compiled plan in Phase 1 can reach.

Note `LogScaler` is *already* a LUT with interpolation and an exponent shift --
there is no `Math.pow` in the hot path.  The cost is interpretation overhead
around it, not the math.

## WASM: The Axis Is Voices, Not Samples

Built with the clang already on the box (`--target=wasm32 -nostdlib -O3
-msimd128`), no emscripten -- a 1.4 KB freestanding module using the same
`WebAssembly.compile` + imported-memory pattern [`FFT.js`](../src/algo/FFT.js)
already uses for pffft.

| kernel shape | WASM vs JS |
|---|---|
| serial IIR, scalar (SVF core) | **1.02x -- a wash** |
| serial IIR, **4 voices as SIMD lanes** | **4.02x** |
| element-wise, scalar (gain/mix) | 6x |
| element-wise + SIMD | 15x |
| boundary cost, 160 calls/block | 0.03% core -- irrelevant |

The first row is the one that kills the obvious plan.  Rewriting a filter in
WASM buys **nothing**: V8 is already at parity on dependency-chained scalar
float math, and `-ffast-math` makes it *worse* (0.75x) by reassociating the
feedback chain.  A component-by-component port would be a large project for a
1.0x.

The second row is the one that matters.  A filter is serial *in time*, but its
voices are completely independent -- so four voices vectorize as four SIMD
lanes even though each lane is a feedback loop.  That is a 4x on precisely the
cost that dominates the profile.  Element-wise work vectorizes too, and by a
larger factor, but it is applied to components that were already cheap.

The catch: SIMD across voices needs voice-interleaved memory (`in[s * 4 + v]`),
the transpose of the current `[voice][ch][sample]`.  That put the buffer layout
on the critical path -- though for a different reason than it first appeared;
see Phase 3 below.

The reason element-wise JS loses 6x even before SIMD is worth knowing: JS
promotes every `f32` to `f64` to do arithmetic and rounds back on store.  On
element-wise work that is pure tax.  On an IIR chain it hides behind the
dependency latency, which is why the first row is a wash.

## Architectural Read

Beyond throughput, two structural issues.

**The executor interprets instead of executing a plan.**
[`BufferEngine._comp`](../src/engine/BufferEngine.js) re-derives graph *shape*
375 times a second: `Object.entries(ins)`, `sources.get(port)`,
`components.get(con.srcID)`, the `disabled` walk up the owner chain, a fresh
`Set` for the DFS, and `_acc`'s dispatch on type strings.  None of it changes
between edits.  The throughput cost is small (~1.2% of a patch, dwarfed by the
DSP) but the *clarity* cost is not: per-block code and per-edit code are
interleaved, so neither reads cleanly and the specialization opportunities above
are invisible.

**`AudioGraph` mixes edit-time mapping with realtime execution.** Roughly 250
of its 482 lines -- `faceOnly`, `ownData`, `_hoistFace`, `_portMap`,
`resolveInputs` / `resolveEndpoint` / `resolveElement`, `_rewire`,
`analyzeDomains` -- are compound name resolution and UI-echo shaping.  They run
on edits only, but live in the class the audio thread calls `process()` on, and
can only be tested by standing up a worklet.

## What Was Done

All of it is checked against `test/`, which is the other half of this work: the
engine now runs outside a browser, so a change is compared against the code it
replaced rather than judged by ear.

 - `test/build.sh [ref]` mirrors `src/` into a tree Node can import, with Vite's
   defines substituted and a stand-in for the registry's `import.meta.glob`.
   Given a git ref it builds that revision instead, which is how a change is
   A/B'd against its predecessor.
 - `test/tools/ab.js` runs both trees over the same graphs and compares **every
   sample**, driving graph edits mid-run -- add and remove connections, delete
   and add components, toggle `disabled`, edit a compound face -- because a plan
   is only correct if every shape change drops it.
 - `test/run.js` records and checks a baseline (`golden.json`).
 - `test/curve.js` compares the port curves against the previous `portScale`
   across every port config in the codebase.
 - `test/kernels.js` measures a WASM kernel against its JS twin in dB.

Both oracles were themselves tested by perturbing the engine and confirming they
noticed: a 0.1% amplitude change is caught and correctly attributed, and a
0.01% change to one sample per block shows up in every graph that uses it.

### The curves are one implementation now

`portCurve.js` holds the value <-> position mapping, and both `portScale` (the
controls) and `BufferEngine` (the DSP) go through it.  That is what the `ratio`
bug was: two implementations, one of which never learned the third curve.

Verified across all 145 port configs in the codebase against the old
`portScale`: **two changed, both the same thing.** `Compressor.thresh` declares
`max: 0`, and the old `hi = cfg.max || 0` turned that falsy zero into **1** --
so that knob spanned -60..+1 while the DSP used -60..0.  `??` fixes it.  All
else is identical to within 1e-9, and the DSP and control curves now agree
exactly.

### Phase 1 -- the plan

`BufferEngine.compile` lowers the graph to a flat ordered array of closures, one
per component, each holding its resolved buffers and the transfer each port
needs.  `process` is `for (const step of plan) step(ctx)`.

Invalidation is **lazy**: a shape change nulls the plan and the next block
compiles a fresh one.  That way a multi-command edit (deleting a component takes
its connections with it) costs one compile between them, and a missed
invalidation is impossible to forget.  The trigger is `_reanalyze()`, which
every shape change already went through, plus `set-value` where the key is
`disabled` -- that one looks like a value but decides what the plan reaches.

Aliasing came with it: where a connection is audio-to-audio within one voice
domain, the destination port simply *is* the source's buffer, and the copy goes
away.  Two bugs on the way there, both worth recording:

 - a disabled component's transfer target is its **bypass output**, not its
   input, so aliasing silently dropped the bypassed audio;
 - overwriting `inputs[port]` destroys the buffer the component owns, so
   removing the connection later would have filled the *upstream's* output.
   Components now keep `owned`, and `compile` restores it before deciding again.

**Throughput: neutral.** 0.98x to 1.18x across the suite, which is what the
profile predicted -- the marshalling was ~1.2% of a patch against DSP costing
tens of times that.  The plan earns its place by separating per-edit from
per-block code, not by being faster.

### Phase 2 -- the split

`AudioGraph` was 482 lines of two unrelated jobs.  Now:

 - `CompoundMap.js` (183) -- port and element resolution, face hoisting, echo
   shaping, and which external inputs a face edit re-pointed.  Pure: it reads
   configs and returns endpoints, so it can be tested without a worklet.
 - `VoiceDomains.js` (384) and `VoiceSet.js` (111) -- how wide each component
   runs, and the voices it runs (see "Voices").
 - `AudioGraph.js` (422) -- applies a command, keeps the graph, holds the plan.

No behaviour change, and the face-edit path is covered sample-exactly.

### Phase 3 -- the arena

`Arena.js` puts a graph's port buffers in one block, handing out `subarray`
views.  The component API is untouched -- `inputs.audio[vo][ch][s]` still
indexes a `Float32Array`.

Be clear about what this is and is not.  **It is not a DSP optimization**: a
subarray view indexes exactly as a standalone array does, measured as a wash
(1.33% vs 1.27% core in isolation), and the audio loop cannot tell the
difference.  What it buys is allocation: adding a component costs **0.0074 ms
instead of 0.0489 ms**, 6.6x less, and that allocation happens on the audio
thread, where allocating is what invites the collector in.  A poly patch holds
184 KB in one block rather than ~544 separate arrays, and a graph load is 8%
faster.  That is the whole case for it.

Growth is by **chunking**, never by growing a buffer: a full chunk is left alone
and the next allocation starts a new one, so a view handed out earlier can never
move or be invalidated.  Verified by building a graph up to 134 components while
it plays, across 5 chunk boundaries -- the audio from the components added first
is bit-identical throughout (`bigGraph` in the suite).

The chunk size is fixed rather than doubling, on purpose.  1 MB costs ~0.13 ms
to allocate, 5% of a 128-frame block at 48 kHz, once per ~44 components.
Doubling
would trade that for rarer but far worse spikes: a 16 MB chunk is 0.27 ms.  On a
real-time thread, predictable and small beats rare and large.

### Phase 4 -- the first attempt, removed (see 4b for what shipped)

A SIMD kernel, a freestanding build script and a loader were written, verified
against their JS twin, and then **deleted**.  They are recorded here so the
reasoning is not repeated.

The kernel worked -- bit-identical to the JS in most cases, worst -142.8 dB
where
f32-vs-f64 accumulation order shows -- and it was pointless.  It accelerated
`VoiceSum`, which costs ~0.05% of a core.  Building infrastructure for a
component that was never slow is how a codebase acquires a half-finished WASM
layer, and half a WASM layer is worse than none.

The measurements that matter, from the table above, are worth keeping in view
before anyone tries again:

 - serial IIR, scalar: **1.02x**.  Rewriting a filter in WASM buys nothing.
 - element-wise + SIMD: 6-15x, but only on components that were already cheap.
 - **SIMD across voice lanes: 4.02x** -- and `FilterSVF` is 41% of DSP time.

Only the third is worth having, and it is one deliberate project rather than a
seam to be laid in advance: thirteen filter modes, Butterworth cascades, the
tanh drive and the RBJ shelf/bell, with a per-sample `Math.tan` that has no
exact
SIMD equivalent -- so it would verify to a tolerance rather than bit-exactly,
and
that is a sound-quality decision to take deliberately.  The test harness is in
place to check it when the time comes.  Nothing else about the engine needs to
change first; a kernel that wants voice-interleaved data can transpose locally,
which costs ~0.03% against a saving of ~0.8% per filter.

### Phase 4b -- the Wavetable kernel, which IS worth it

The section above still stands for filters.  It does not stand for `Wavetable`
unison, where a kernel now ships: `src/algo/wavetable.c`, built by
`tools/BuildWasm.sh`, loaded through `algo/WaveKernel.js` the way `FFT.js`
loads pffft.  What made the difference was not SIMD, it was changing the data
first.

The obstacle was never arithmetic, it was the **gather**.  The interpolator
takes four taps at data-dependent positions per lane, and WASM SIMD has no
gather instruction -- four lanes would have meant sixteen scalar loads plus
lane inserts, more instructions than the scalar version.  Modelled at 1.6-2x
for a large project, which is not worth doing.

The **Farrow structure** removes it.  Niemitalo's interpolator is linear in the
taps and cubic in the fraction, so its four polynomial coefficients are a
property of the table position, not of the read: precompute them per position,
interleaved, and a read becomes four *contiguous* loads and a Horner in z.  One
`v128` load per lane.  Four of those plus a 4x4 transpose feed the whole
polynomial four-wide.

Measured, in order, each against the one before:

| step | 63 lanes | 15 lanes |
|---|---|---|
| baseline (before any of this) | 1.00x | 1.00x |
| block-level work: shared channel pass, pre-morphed frames, hoisting | 5.8x | 4.3x |
| Farrow bank, still in JS | 7.8x | 5.4x |
| WASM SIMD kernel | **16.5x** | **8.9x** |

86.7% of a core down to 5.2% for a 63-lane patch.  Note the JS Farrow row: the
restructuring is worth 1.35x on its own, before any SIMD, and the kernel is
worth 2.2x on top -- so the algorithm change earns its keep either way, which
is the opposite of the `VoiceSum` mistake above.

Two things about the kernel are worth carrying forward.

**Phase is Q0.32 fixed point**, not float.  The wrap becomes an integer
overflow and the table position a shift.  f32 phase does not work -- 24 bits of
mantissa leaves 13 for the sub-sample fraction after the table index, which is
audibly coarse -- and f64 halves the SIMD width for the one part that needs it
least.

**It is checked to a tolerance, not to samples** (`test/kernels.js`).  A fresh
note matches the JS reader to -132 dB; 2.4s of held notes settles at -86 dB,
against the interpolator's own 66 dB.  The residual is the fixed-point phase
quantisation amplified by waveform slope, and getting the *bounded* part right
took two tries: accumulating the increment per sample rounds it to f32 every
sample, and since that rounding is identical each time for a steady note it is
a fixed frequency error per lane whose phase cost grows without bound.  Summing
the increments in f64 on the JS side and deriving each sample's phase from the
block's start makes the error a property of the block instead.  If a tighter
figure is ever wanted, doing that one multiply in `f64x2` buys about 40 dB for
roughly 12% of the kernel.

## Voices

Polyphony belongs to the note source.  A MIDI In or a Piano Roll owns a
`VoicePool` sized by its own `voices` setting, and that is the only place a
voice is created.  Everything else has a **width** -- the `max` over its voiced
inputs -- so a component runs as many times as the widest thing feeding it, and
once if nothing voiced does.

Nothing merges.  A 3-voice part and a 4-voice part meeting at a mixer make it 4
wide, and its voice 3 carries only the part that has one.  A component reaching
two widths takes the larger, so there is no conflict to report.

`VoiceDomains.analyze` assigns every component the set of voices it runs and
returns the pools and derived sets that need a tick each block.  Widths settle
to a fixed point: a `perVoice` component takes the width of what it FEEDS, and
widening one can bring another within reach.

### The flags

| flag | meaning |
|---|---|
| `polySource` | owns a pool of `voices` voices (MIDI In, Piano Roll) |
| `perVoice` | diverges per voice, so it takes the width of what it feeds |
| `voiceStack` | multiplies width: `stack` voices per voice of its input |
| `collapse` | ends it -- one voice, or one stack level narrower |
| `voiceless` | pinned to one voice by class (Beat Seq) |
| `shared` | pinned to one voice by instance, from the context menu |
| `hold` | audio here leaves the engine, so its level says a voice is sounding |
| `mix` | its audio inputs are added to each other, so a mono one is added once |

`perVoice` is deliberately a **short list** -- `RandomWalk`, `Noise` and
`VoiceSpread`.  It is not "has per-voice state"; it is "diverges in a way worth
paying the voice count for".  A plain LFO renders the same value in every voice,
so N copies would cost N times as much for an identical result -- and the opt-in
is a patch cable: feed a `VoiceSpread` into one and the width comes with it.
`PVDRShift` and `STFTShift` are excluded on purpose: they diverge only in
phase-randomisation detail and are among the most expensive components there
are.

`shared` and `voiceless` are the same statement -- pin the width to 1 -- made
per instance and per class.  `BeatSeq` declares `voiceless` because a pattern is
one decision however many notes are held, so a wired gate must not make it, or
every Sampler after it, run once per voice.  Both are carried by an enclosing
compound the way `disabled` is, so a library Random LFO can be pinned without
opening it.

### How a voice is read across

`voiceMap(src, dst, summed)` gives, for each destination voice, the source voice
it reads:

| | | |
|---|---|---|
| same set | identity (`null`) | they line up and go idle together |
| src is an ancestor | `v / N` | a stack replicates each parent voice |
| dst is an ancestor | `v * N` | a collapse reads the first of each group |
| src is one voice wide | `0` | mono broadcasts to every voice |
| ...into a summed port | `0` or `ABSENT` | voice 0 alone: the copies would be added back together |
| otherwise | `v` or `ABSENT` | index for index, absent past src's width |

`ABSENT` is what makes widths work: voice 3 of a 4-voice mixer holds only what
actually has a voice 3, and gets the port's unconnected value otherwise.
Broadcasting voice 0 there would put one note's audio underneath every other
note's.

`summed` is the audio input of a `mix`, `hold` or `collapse` component -- the
places where contributions are ADDED, to each other or across the voices.  A
mono source broadcast into one of those is summed once per active voice, so a
free-running pattern got 6 dB louder while two keys were held on an unrelated
part of the project, 9.5 dB at three.  Everything that PROCESSES per voice still
broadcasts: a paraphonic VCA, a per-voice filter, a ring modulator's carrier.
There the copies come out different, which is the reason to make them.  (`Math`
in `add` mode is a mixer too, but says so in a port rather than in its config,
so there is nothing static to read.)

`null` is the only case that may **alias** -- the destination input simply IS
the source's buffer, no copy.  Every other case must also check that the source
voice is active: two different sets do not go idle together, and an idle voice's
buffer still holds what it last held, so reading it would sum in a note that has
already stopped.

Sets on one ancestor chain are not a choice.  `deepest()` joins the deepest, and
the levels above read it back through the narrowing map -- each of their voices
takes the first of its group, which is what a one-voice component would have
given them.  This is load-bearing: wiring a Scope's gate to a MIDI In puts the
keyboard's 8 voices in reach of a Voice Spread feeding a stack of 32, and giving
it a width of its own there changes the SOUND, spreading the detune across 32
voices instead of the stack's 4.

### Derived sets

Where two unrelated widths meet, the component gets a `VoiceSet`: a width, and
per-voice `active` flags OR'd from its contributors once a block.  Contributors
one voice wide are excluded -- a mono signal reaches every voice but creates
none, and letting an LFO's always-on voice 0 in would light up every voice of
everything it modulates.

A set with no contributors at all -- a `perVoice` component that reached several
unrelated widths -- runs all of its voices.  Its consumers derive from IT, so
following them would be circular.

`SetVoice` passes `live` through to the voices feeding it, the way `StackVoice`
passes it to its parent, so a component declaring itself still sounding reaches
the voices that own the lifecycle wherever it happens to be running.

A set as wide as a stacked input adopts that input's `stack`, because it indexes
exactly as that input does -- and `VoiceSpread` reads `ctx.stack` to decide what
to spread ACROSS, so without it a Spread that also feeds an unrelated source
detunes across the whole set instead of across each note's copies.

Sets are cached by component id across the width fixed point, so a set that a
backward pull points at survives the next round of analysis.

### Allocation follows the width

A component sizes its port buffers and its per-voice state from
`ctx.voices.length`, which `AudioComponent._build` scopes to its own set exactly
as `BufferEngine` does per block.  `resize` rebuilds it when, and only when,
analysis moves it to a width it does not already have.

Per-voice cost differs by four orders of magnitude between components:

| | per voice | at 8 voices | at 64 |
|---|---|---|---|
| `ConvolutionReverb` | 32.6 MiB | 261 MiB | 2.04 GiB |
| `Delay` | 4.00 MiB | 32.0 MiB | 256 MiB |
| `Freeverb` | 0.42 MiB | 3.4 MiB | 27.0 MiB |
| `FDNReverb` | 0.32 MiB | 2.6 MiB | 20.5 MiB |
| `CombFilter`, `Phaser`, `FilterSVF` | ~0 | ~0 | ~0 |

Which is why the default is one voice wide rather than a global maximum:

| a mono osc -> delay -> Freeverb -> out | DSP state |
|---|---|
| sized from a global 8 | 35.4 MiB |
| sized from its width | **4.4 MiB** |

Two things this constrains:

 - **`onAddConnection` caches the source's `outBuf` by value**, so a rebuild
   leaves every consumer holding a stale arena view.  `_resizeComponents`
   re-points them all whenever anything was rebuilt.
 - **A rebuild destroys DSP state.**  Fine for a delay line, not for the
   `Sampler`'s recording, which is user data the project holds no copy of -- so
   a node may define `setVoices(ctx)` and resize only its per-voice state
   instead.

### Stacking

| | |
|---|---|
| `VoiceStack(N)` | child pool, width = parent x N; voice `v` <- parent `v/N` |
| `VoiceSpread` | a value per voice of the stack (or of the width) |
| `VoiceSum(all)` | collapses to one voice |
| `VoiceSum(stack)` | folds each stack group onto the level above |

Two notes into a Stack(8) gives 16; summing the stack returns 2, not 1.

A stacked pool's voices are **proxies** onto the parent's, not copies: `gate`,
`freq`, `vel` and `active` read through, and `live` writes back so an envelope
in a stacked voice still holds its parent alive.  Nothing is copied per block.

`VoiceStack` belongs where the voice *begins* -- between the note and the
oscillator -- so the oscillators themselves are per stack voice:

    MIDI In.freq -> Voice Stack.signal -> Phase Gen.freq -> ... -> Voice Sum

Stacking after the oscillator makes identical copies, which is level and nothing
else.  It has a `signal` passthrough pair as well as an `audio` one for exactly
this reason.

Both the stack count and the sum's mode are **structural**: they decide how wide
things are, so they are face values that re-analyze the graph rather than wired
inputs that could be modulated.

A sum divides by `sqrt` of the stack it folds -- `ctx.stack` in `stack` mode,
`ctx.stackAll` (every level down to mono, multiplied) in `all` -- so turning a
stack up does not turn the patch up with it.  The **stack alone** is divided
out: separate notes are a mixer bus, and dividing by what is held would pump as
the chord changes.  Identical copies sum coherently and still come out `sqrt(N)`
hot, which is the same trade `Wavetable`'s unison makes, and an unspread stack
is level and nothing else anyway.  The `gain` knob is trim on top.

`STACK_CAP` is 64 **sounding voices**, and going past it **refuses the
widening** rather than clamping it -- clamping would quietly change how many
voices a patch has, and being visible is the point.  Reported by name through
`ctx.warn`.

It counts voices rather than slots because a pool carries twice its polyphony in
slots, so counting those made a Voice Stack's own maximum of 16 unreachable.
The consequence to watch: 64 voices is 128 slots, and a `Delay` that wide is 512
MiB.  Nothing stops that yet -- the discipline is to collapse before the shared
effects, and the honest guard would be a per-domain memory budget rather than a
voice count, which is what the inspector readout below is groundwork for.

## When a Voice Ends

Three things can say a voice is still sounding, in order of authority:

| | held by | beats |
|---|---|---|
| `voice.on` | the gate is down | everything |
| `voice.live` | a component that KNOWS -- a release, say | a measurement |
| `voice.measured` | what actually reaches the output | nothing |

`live` is the component's: `ADSREnvelope`, `Curve` and `PianoRoll` set it on a
voice they know is still sounding.  It outranks a measurement because it is
exact where a measurement is a heuristic -- a tremolo through zero sits below
the threshold for ~100 ms, and without the ordering a note in its release would
be cut on the dip.

Nothing measured at all defaults to dead, so an unmeasured released voice does
not stay active for ever.  `processInputs` also lets a voice climb back out of
GRACE when `live` or a loud measurement returns, rather than letting the 50 ms
run down.

### Measuring what reaches the output

No single point can answer it.  Loud at a Voice Sum says nothing if a mono
attenuator past it means none of that is audible; quiet at a mixer input says
nothing about the sum; loud at the output says nothing about one voice, because
the rest of the mix is in it.

So `BufferEngine.measure` walks **backwards** from wherever audio leaves the
engine and takes the **minimum along the path** -- a quieter point downstream
means less of it got through, and a louder one means the extra came from
something else in the mix.  Either way the smaller number is the honest one.
Across paths it takes the **maximum**, since a voice reaching the output by a
dry send and a wet send is sounding if either carries it:

```
carry[sink with `hold`] = +Inf,  everything else -Inf
walking the plan backwards, for component Y and each voiced input port p from X:
  r = p is a measurement point ? rms(Y.inputs[p]) : +Inf
  for each of Y's voices v:  s = map[v]
    carry[X][s] = max(carry[X][s], min(carry[Y][v], r[v]))
```

One pass covers every voice, because the carry is an array and the per-voice
part is the inner loop.  At the source, `-Inf` means unmeasured, below `1/60`
RMS means silent, and anything above means sounding.

**`-Inf` is not silence.**  It means no path to the output at all, so a chain
that only reaches a Meter is unmeasured -- it neither holds a voice nor kills
one.  Only `hold` starts a carry, and only `AudioOut` declares it.

**Measurement points are structural**: a mixer's inputs, a collapse's input, and
a `hold` component's input.  Nothing between them needs measuring, because every
attenuator sits upstream of one of them and its effect is already inside that
reading.  A collapse's input is there on its own account -- it is the only place
one voice of a sum can still be told from the others.

**A collapse spreads the carry back across its group.**  `voiceMap` is
many-to-one the other way round, so what comes back for the summed voice has to
reach every voice that fed it: the full width for `all`, each stack group for
`stack`.

The pass is **skipped entirely** unless some active voice has `live` clear,
which is only true while something is tailing off -- a held note has its gate
down and a releasing envelope declares.  Measured across the bench suite the
whole change is a wash, 0.91x to 1.08x, inside the noise the profile warns
about.

The component interface is untouched by any of this: outside the note sources a
component reads `.active` and at most writes `.live`, and both work unchanged on
a derived voice record.

## MIDI

 - **`voices`** on MIDI In and Piano Roll: `port: false, structural: true`.  It
   decides pool width at analysis time.  Piano Roll's greedy voice colouring
   follows it for free, because `_build` replays `onEdit` after a rebuild.
 - **`channel`** on MIDI In and MIDI Out, as a real port.  On MIDI Out a
   per-voice channel splits a poly part across channels, and it is read inside
   `process` where the buffer is valid.  On MIDI In it is read when a note ON
   arrives, so it takes index 0 -- a per-voice value means nothing there, since
   the filter decides whether there is a voice at all.  Displayed 1-16, sent
   0-15; 0 is omni on an input.
 - **MIDI Out owns its relay.**  It keeps per-voice `on`/`note`/`chan`, does its
   own gate edge detection and calls `ctx.onNote`.  The channel a note went out
   on is remembered per voice rather than re-read at note-off: whatever the port
   says by then, the device is holding the note on the channel it arrived on.  A
   voice that goes away while holding still owes a note-off, and that has to run
   before the inactive-voice skip or the note hangs on the device.

`AudioGraph.onMIDINote` routes live notes: it walks the source pools and asks
each MIDI In's channel port what it accepts.  So two MIDI Ins on different
channels cannot take each other's voices, and two on the same channel share
them, being duplicates.  `VoiceManager` is now just the one-voice default pool.

The port decides what is **accepted** and nothing else.  A held note is keyed by
the channel it arrived on as well as its number (`VoicePool`'s `noteID`), and a
note-off is matched against that key -- so a MIDI In moved to another channel
cannot strand what it is already holding, and one listening omni hears the same
note from two devices as two notes rather than one blocking the other.  MIDI
Out's per-voice `chan` is the same rule on the way out.

## The Output Stage

`engine/outputStage.js` owns it, and `AudioProcessor` applies it once to
`outputs[0]` after the graph has run.  `AudioOut` sums its own contribution and
nothing else.

 - **`headroom`** -- a project parameter in dB, default **-9**, clamped to
   -40..0.
 - **`softClip`** -- a project parameter, default **on**.  Exactly unity below a
   0.7 knee (-3.1 dBFS) and asymptotic to full scale above it: `k +
   (1-k)*tanh((|x|-k)/(1-k))`.  `tanh'` is 1 at the origin, so value and slope
   are both continuous at the handover.  WebAudio hard clips at +/-1 anyway.

Both live in the project file next to `bpm`, and in a **Project Settings**
dialog off the main menu.  -9 dB and a 0.7 knee are a pair, not two guesses: a
patch peaking at full scale lands at 0.355, comfortably below the knee, so
headroom alone handles the ordinary case and the clip only catches resonance and
feedback.  `test/output.js` asserts that, plus transparency, bounds,
monotonicity, odd symmetry and slope continuity.

They are **project** settings rather than inputs on a component because
`AudioOut` adds its contribution to the shared bus and there can be several of
one: each instance would re-attenuate everything added before it -- `X*s(1+s)`
for two, measured 1.342x against a naive 2x -- and the result would depend on
plan order.

Deliberately rejected: dynamic normalization by active voice count.  It trades
level jumps for pumping, and it means pressing a key ducks the notes already
sounding.  Someone who wants that wants a limiter.

## Random Streams

`ctx.nextSeed()` hands out a fresh PRNG seed per generator -- one per voice, per
channel, per instance.  `algo/seed.js` advances an LCG and puts murmur3's 32-bit
finalizer on the way **out**.

The avalanche is the point, not decoration.  Consumers run the same LCG onward
from the seed they are given, so returning raw consecutive states put every
generator in a patch on one shared orbit a draw or two apart: two voices of
Random Walk walked the same walk offset by one step, and `Noise`'s right channel
was its left delayed by one sample -- correlation 1.0000, a comb filter rather
than stereo.  Verified now at 0.048 channel correlation, and a walk spread
across 4 voices of 1.20 of the 2.0 range against 1.16 for genuinely independent
streams.  Both are pinned in `test/voices.js`.

The same source is used by the test harnesses rather than copied into them, so
what the tests exercise is what ships.

## What a Component Costs

`voiceStats.js` walks each component after analysis -- never per block -- and
reports how many notes can sound, how many copies of each, and what it holds.
The inspector shows it per selection.

Buffers go out **by id** rather than as a total, so the panel can union them
across a selection: two Samplers on one sample must count it once, and one
Sampler must not count its own per-voice views separately from the recording
behind them.  Those two are how it came out at 64 MiB holding 32.

Port memory is computed from the spec and the width rather than walked, because
the arena hands out views into one shared block and walking would report the
block.

## Voices: What Is Open

 - **How stacking folds in.**  A stack is a width multiplier and a Voice Sum in
   `stack` mode is its inverse, so `stackPool` and `StackVoice` may well become
   unnecessary -- their jobs are proxying the note bundle, which no downstream
   component reads, and the `live` write-back, which `SetVoice` now does too.
 - **`STACK_CAP` should become a memory budget.**  Per-voice cost differs by
   four orders of magnitude between components, so a voice count is the wrong
   unit, and the readout above makes the byte count honest.
 - **A single-connection input port can hold two connections at once.**
   `add-con` to an occupied port replaces `comp.sources` but leaves the first
   connection in `graph.connections`.  Analysis keys upstream by port so the
   last wired wins, which is what the plan reads -- but the stale entry should
   not be there.
 - **The project `nVoices` is no longer a default for new sources.**  `voices`
   carries its own default of 4 in the class config, the same number; wiring the
   project setting through to it is a UI job.
 - **Feedback through a `perVoice` component** iterates like everything else
   here, but has not been tested.
 - **The UI has no concept of a width.**  Scopes pick a trace with
   `ctx.lastVoice`, but every knob ring, filter response curve and envelope
   overlay reads voice 0 unconditionally -- `_actual` is `dst[0]`.  So a filter
   curve draws voice 0's cutoff beside a scope tracing the voice you just
   played.  Pointing `_actual` at `ctx.lastVoice` costs nothing.

## Constraint: Real-Time Editing and Auditioning

None of the phases may slow down or glitch live editing -- dragging a knob,
drawing a curve, or hovering a library entry to hear a wavetable.  That is a
hard constraint, and it is worth writing down *why* it holds, because Phase 1
could easily break it if implemented carelessly.

The load-bearing fact is that **auditioning only ever writes `config.data`.**
Every audition path -- `mediaHolder.previewMedia`, `MediaResolve.audition`,
`MediaResolve.load`, and the `previewEdit` calls in `Curve.vue`, `BeatSeqEditor.vue`
and `PianoRoll.vue` -- emits patches of exactly one shape:

```js
['set', ['data', ...], value]
```

The path reaches wherever in `config.data` the element keeps what it draws --
one lane of an Automation, one pattern of a Beat Seq (`elDataPath`) -- but it
starts at `data` and stays inside it.

It never touches `inputs`, `outputs`, `ui`, the component set, or the
connections.  Decoding happens on the main thread first: `MediaResolve` pushes a
prebuilt sample pyramid as `data._levels`, precisely so
[`Wavetable.onEdit`](../src/audio/Wavetable.js) can swap tables without
decoding on the audio thread, and it crossfades (`fadeFrom` / `fadePos`) so the
swap does not click.

So the invariant each phase must preserve is:

> The execution plan is a function of graph **shape** and port **spec**.  It is
> never a function of `config.data`.

Today's code already draws that line in the right place.  `_reanalyze()` is
called from `_addCompound`, `onAddComponent`, `onDelComponent`,
`onAddConnection`, `onDelConnection`, `delComponent`, and the compound
*face*-edit branch of `onEdit` -- and from nowhere else.  A leaf `onEdit` and
`onSetValue` do no analysis at all, and `comp-edit` reaches
`AudioGraph.onEdit` directly rather than through `command()`, so it raises no
echo either.  **A wavetable audition currently performs zero graph analysis, and
Phase 1's job is to keep it that way**, not to add a blanket recompile.

Phase by phase:

 - **Phase 1** must key recompilation on the existing `_reanalyze()` trigger
   set, never on `set-value` or a `data` edit.  Done that way it *improves*
   auditioning: Phase 0's scaler cache is the pattern -- a knob drag rebuilds
   one closure instead of re-deciding the same branch chain 128 times a block.
 - **Phase 2** is a pure refactor of code that only runs on edits.  No effect on
   the audition path beyond making it testable without a worklet.
 - **Phase 3** must size and allocate the arena on shape change only -- the same
   events that already replace `BufferEngine` in `onReset`.  A `data` edit must
   not reallocate.  It also relies on components not caching port buffers across
   blocks, which holds today (verified: every write goes to `outputs.*` or
   component-owned state, and the only input-derived stashes are scalars) and
   becomes an invariant to keep.
 - **Phase 4** has the one real hazard: a kernel must be **data-driven, never
   code-generated per config**.  Generating or re-instantiating a module on a
   config change would cost milliseconds on the audio thread -- a dropout on
   every audition.  Tables live in linear memory and the kernel takes a pointer;
   a new table is one `set()` into the arena on the edit message, outside
   `process()`, exactly where the JS version already does its work.  Budget
   arena space for two tables per oscillator so the existing crossfade still
   has both resident.

A wavetable oscillator's per-sample interpolated lookup is element-wise across
voices, which puts it in the category that vectorizes well -- so `Wavetable`
is a good Phase 4 candidate on its own merits, not just a risk to manage.

## Fixed: `scale: 'ratio'` Was Modulated Linearly

`portScale.js` maps three curves for the controls -- `linear`, `log` and `ratio`
(true geometric, needs min > 0) -- but the port scaler only ever distinguished
`log`, so a `ratio` port's *modulation* was applied linearly.  Three ports use
it, all of them a `rate`, all symmetric about 1: `SyncPhase.rate` (1/32..32),
`Curve.rate` (0.01..100) and Beat Seq's own, since removed -- a step rate is
what its phase input is for.

The symptom was worse than a wrong curve.  A value of 1 sits at 50% on a
geometric knob but normalizes to 3.0%, 1.0% and 5.9% linearly, so with a mod
depth of 0.5 the position `0.0303 + x * 0.5` reached zero at `x = -0.06`: **the
lower 94% of the modulation signal all mapped to `min`.**  Rate modulation
downward was a cliff rather than a slope, and upward it was compressed -- full
signal gave 17 where the knob read 32.

The fix folds both curves into one branch.  `log` and `ratio` are the same
geometric mapping and differ only by an offset of 1, which `log` carries so a
min of 0 still leaves a ratio to work with -- and `LogScaler.scale` already
computes `min * 2^(pos * octaves)`, which *is* that mapping.  So `off` is 1 for
`log` and 0 for `ratio`, and one closure serves both.  Verified against
`portScale`'s own `toPercent`/`fromPercent` across the full signal range on all
three ports: max relative error 8.7e-8, which is just `LogScaler`'s 2048-entry
LUT interpolation.  Log, linear and unmodulated ports are bit-identical to
before.

Two guards came with it, both of which could reach NaN and so poison everything
downstream -- and with `ctx.debug` now off, nothing would trip on it:

 - a degenerate range (`min >= max`) is checked before any curve, since every
   one of them divides by the span;
 - a `ratio` port with `min <= 0` has no ratio to give, so it takes the shifted
   form.

`_buildScaler` also warns once on a scale name it does not recognize.  It runs
only when a port's config changes, so the warning is free -- and it is what
would have caught this instead of silently sounding plausible.

Still deliberately unfixed: the mapping is implemented **twice**, here and in
`portScale.js`, with nothing holding them in step.  `ratio` is the proof they
drift.  Unifying them into one curve module both consume belongs with Phase 1's
compiled per-port scaler, which wants to own exactly that.

One behavioural consequence: a saved project with mod dialled in on one of those
three rate ports will sound different -- corrected to what its knob has been
drawing all along.

## Layout Is Not Schema

A component config carries two unrelated things: what it IS -- ports, values,
data, strips -- and how it LOOKS -- where it sits, how big it is, its face.
The first is schema and both threads build it (`strips.buildConfig`); the
second is the front end's, and the audio thread draws nothing and measures
nothing.

Where it sits and how big it is used to be four fields folded in beside the
ports (`config.x/y/width/height`).  Two consequences, both of them bugs:

  - `normalizeConfig` -- schema, run on both threads -- had to answer "how
    big?", and it has never seen a face.  It said 3x2.  Anything arriving
    without a size got that box whatever its face declared, and an upgraded
    component always arrives without one, since `upgrade.retire` drops the old
    class's.  A four-channel Mix Pan came back 3 wide.
  - the audio thread carried a box it never read, with a line to stop the
    schema default from eating it, a command to change it, and a clamp to
    bound it.

It is one key now -- `comp.layout = {x, y, width, height}`, `engine/layout.js`
-- and it does not cross.  `faces.schemaOnly` strips it beside the class's
half; `faces.buildFace` fills it from the FACE where a component has none of
its own, which is the answer the schema layer could never give.

The round trip is the part worth knowing about.  **The UI reads its own graph
back out of the audio thread's**: `App.command` only sends, and the UI's graph
is updated when the worker echoes the command back (`App.onEngineCommand`),
which is also what pushes the undo entry.  That is a real dependency -- the
echo carries the message indices, the schema as actually built, and a
compound's whole expansion -- but none of it is layout.

So the two commands that change a box (`rsz-comp`, `mov-comps`) still cross, to
keep their place in that stream, and `AudioGraph` overrides both to echo
without applying: it sequences them and holds nothing.  For `add-comp` and
`load`, the sender keeps the boxes by path (`layoutTree`) and puts them back as
the echo lands (`App.keepLayout`, `applyLayout`) -- by path, because a compound
rides up as one enriched `add-comp` with every leaf nested inside it.

What is still open: the echo itself.  Reading your own graph back out of the
audio thread couples every UI edit to a round trip through the worker, and
layout only stopped riding along -- it did not stop the ride existing.


## Ordering Rationale

Phase 0 is hours and lands roughly a 2x on the dominant component.  Phases 1
and 2 are maintainability work that happens to pay for itself.  Phases 3 and 4
are the only route to a further 4x, but they are also the only phases that touch
the documented component interface -- so they come last, and incrementally.
