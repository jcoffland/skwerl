# Audio Engine Architecture

An evaluation of the engine core, what it costs, and a phased proposal for
making it faster and easier to maintain.  Every number below was measured, not
estimated; the harnesses are throwaway Node scripts reproducing the real code
paths (`src/algo/SVF.js`, `src/engine/LogScaler.js` and friends imported
verbatim).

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
the transpose of the current `[voice][ch][sample]`.  That makes the buffer
layout the real enabler, and it is why Phase 3 below is a prerequisite rather
than an optional tidy-up.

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
on edits only, but they live in the class the audio thread calls `process()` on,
and they can only be tested by standing up a worklet.

## Proposal

### Phase 0 -- free wins, no architecture change

 - `SVF`: skip the drive stage when `wgt` is 0.  **1.99x** on every `FilterSVF`
   at default drive, bit-identical.
 - `BufferEngine`: cache a specialized scaler closure per port config.
   **2.3-3.1x** on modulated ports, bit-identical.
 - `ctx.debug`: default off.  0.27% of a patch, and its `throw` on NaN is a
   development aid, not production behaviour.

The closure also closes off an **unsound cache**, though a latent one.  The old
`_scale` kept `cfg._octaves` behind `if (cfg._octaves == undefined)` -- computed
once and never again -- and `cfg._logValue` keyed only on `cfg.value`.  Had a
port's `min` or `max` ever changed, the mapping would have stayed on the old
octave span until the next rebuild; forced to happen, a port moved from
20..20000 to 200..2000 reads 76580 where ground truth is 2000.

Nothing triggers that today.  A face element's `min`/`max`/`scale` overrides
(`uiElement.SPEC_KEYS`) are written by `FaceEditor.setSpec` onto the **ui
element**, not the port config -- deliberately, so that "the port keeps its own
contract" and a wire or a MIDI mapping is unaffected.  So this was a robustness
hole rather than a live bug.  The new cache key is exactly the five fields the
closure binds, so it cannot go stale whatever starts moving later.

Deliberately not included: LUT-ing the oscillators' `Math.sin` (0.36% each).  A
1024-point interpolated LUT changes the harmonic content of the fundamental
waveform -- that is a sound-quality call to make deliberately, not a free win to
fold into a performance pass.

### Phase 1 -- compile the graph to a plan

On edit, lower the graph to a flat ordered array of steps, each holding
pre-resolved buffer references and a transfer function specialized at compile
time (clamp-only, lin-mod, log-mod, mono-broadcast, or *alias*).  `process()`
becomes `for (const step of plan) step()`.  Topological order is computed once.

Justified primarily on maintainability -- it separates per-edit from per-block
code -- with the scaler specialization and copy elimination as the throughput
component.  Aliasing instead of copying is safe: no component writes to or
stashes an input buffer (verified across all of `src/audio/`; every write goes
to `outputs.*` or component-owned state, and the only input-derived stashes are
scalars).  One catch -- `dst.connected` is currently stuffed onto the buffer
array itself and must move onto the step.

### Phase 2 -- split `AudioGraph`

Extract `CompoundMap` (port/element resolution, face hoisting, echo shaping --
pure and Node-testable) and `GraphCompiler` (plan + voice domains), leaving a
thin `AudioGraph` that applies a command, recompiles, and holds the plan.
Mechanical, no behaviour change.

### Phase 3 -- voice-interleaved arena

`allocBuf` currently allocates `voices x channels` separate `Float32Array`s per
port.  Move to one arena per graph with `subarray` views.  Nested vs flat
measured as a *wash in JS* (1.33% vs 1.27%), so this is not a JS speed change --
it is the prerequisite for lane-wise SIMD and for zero-copy WASM.

This is the phase with real design cost, because voice-interleaved layout is the
transpose of what components index today.  The incremental path is
**interleaved sub-graphs**: convert a contiguous run of components, transpose
once at the boundary to JS components rather than per component, and grow the
converted region over time.

### Phase 4 -- SIMD kernels across voice lanes

Only after Phase 3, one kernel at a time, each a pure function keeping its JS
twin as the reference implementation plus a numeric-equivalence test.  That
discipline is what protects maintainability: a kernel is a leaf algorithm behind
a seam that already exists, not a component rewrite.  Start with the `SVF`
2-pole core -- the measured 4x lands on the largest single cost in the profile.

## Constraint: Real-Time Editing and Auditioning

None of the phases may slow down or glitch live editing -- dragging a knob,
drawing a curve, or hovering a library entry to hear a wavetable.  That is a
hard constraint, and it is worth writing down *why* it holds, because Phase 1
could easily break it if implemented carelessly.

The load-bearing fact is that **auditioning only ever writes `config.data`.**
Every audition path -- `mediaHolder.previewMedia`, `MediaResolve.audition`,
`MediaResolve.load`, and the `previewEdit` calls in `Curve.vue`, `StepSeq.vue`
and `PianoRoll.vue` -- emits patches of exactly one shape:

```js
['set', ['data', key], value]
```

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
   one closure instead of re-deciding the same branch chain 128 times a
   block.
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
`Curve.rate` (0.01..100) and `BeatSeq.rate` (0.0625..16).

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

## Ordering Rationale

Phase 0 is hours and lands roughly a 2x on the dominant component.  Phases 1
and 2 are maintainability work that happens to pay for itself.  Phases 3 and 4
are the only route to a further 4x, but they are also the only phases that touch
the documented component interface -- so they come last, and incrementally.
