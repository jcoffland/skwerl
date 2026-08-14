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
 - `test/ab.js` runs both trees over the same graphs and compares **every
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
 - `VoiceDomains.js` (77) -- the union-find over poly sources.
 - `AudioGraph.js` (308) -- applies a command, keeps the graph, holds the plan.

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

### Phase 4 -- not done, and the infrastructure removed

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

## Voices, and the Output Stage

The output stage and Step 1 are **done**; Step 2 is next.  The diagnosis is kept
in full below because it is what the design answers to.

### The bug: polyphony is the default, so everything is a voice

Press two MIDI keys in a patch that has no MIDI in it -- `psi-test.skwerl`, a
BeatSeq/Sampler patch -- and the whole thing gets louder and stays that way.
Reproduced with a drone patch containing no MIDI at all:

| | active voices | RMS |
|---|---|---|
| before MIDI | 1 | 1.00x |
| two keys held | 2 | 1.43x |
| keys released | 2 | 1.45x |
| 170 blocks later | 2 | 1.44x |

Two faults compounding, and the second follows from the first:

**Everything defaults to the MIDI pool.**  The global pool *is* the MIDI pool,
and a component only lands elsewhere if a `polySource` taints it -- and only
`PianoRoll` declares that.  So a drum-machine patch renders once per active MIDI
voice and sums.  It is 1.43x rather than 2x only because each copy's oscillator
phase is decorrelated.

**The voice can then never die.**  `VoicePool` resets `voice.live = voice.on`
each block; `AudioOut` sets it back with *"keep voice alive if RMS output is
high
enough"*.  That is meant for release tails, but the audio in the voice is the
drum loop, so the voice re-asserts itself forever and never reaches `GRACE`.
Once only genuinely-voiced chains are polyphonic, the audio in voice `v` really
is voice `v`'s audio and the heuristic becomes correct again -- so this one
needs
no separate fix.

It is the same root cause that leaves `VoiceSum` unable to narrow anything: with
one pool there is no boundary for `collapse` to act on.

### The output stage

Three findings, all measured, all pointing the same way -- the master stage does
not belong in `AudioOut`.

**The per-voice scale is a constant.**  `1 / fastSqrt(ctx.voices.length)` looks
voice-dependent but `voices.length` is always `nVoices * 2` = 8; nothing varies
it.  Freezing it to its literal value is **sample-identical across all 8 test
graphs**.  That matters for the voice work: decouple headroom from voice count
and changing domain widths cannot move levels, so there is no migration to fear.

**`fastSqrt` is 3.44% wrong, on a constant.**  The master gain is -9.325 dB
where
`1/sqrt(8)` is -9.031 dB -- 0.29 dB off for nothing, since the argument never
changes.  Its comment also claimed *"one Newton iteration to refine"*; there was
no Newton iteration, just the bit hack.  `fastSqrt` is also used in `FFT`
magnitudes and `STFTPitch`, where a reader would assume far better than 3.4%.

*Fixed by adding the missing step.*  Worst relative error over 0..200 falls from
**3.516% to 0.064%**, and it is still faster than `Math.sqrt` -- 1.26 ns against
1.92 ns per call, imported and called at a monomorphic site.  (Measured through
a function reference instead, before V8 inlines it, the order reverses and the
bit hack looks slower than the intrinsic; that benchmark is the misleading one,
since the DSP calls it inlined.)

**Two `AudioOut`s scale each other's audio.**  `process` adds its contribution
to
the shared bus and then scales *the whole bus*, so each instance re-attenuates
everything added before it: `X*s(1+s)` for two, `X*s(1+s+s^2)` for three.
Measured 1.342x and 1.459x against a naive 2x and 3x, matching exactly -- and it
depends on plan order.

So headroom and clipping are **project settings**, applied once to the bus, not
inputs on a component there can be several of.

### Done: the output stage

`engine/outputStage.js` owns it, and `AudioProcessor` applies it once to
`outputs[0]` after the graph has run.  `AudioOut` sums its own contribution and
nothing else.

 - **`headroom`** -- a project parameter in dB, default **-9**, clamped to
   -40..0.  Deliberately not the old frozen constant (-9.325 dB): existing
   projects are test files, and a round number is worth more than bit-identity
   with a rounding error.
 - **`softClip`** -- a project parameter, default **on**.  Exactly unity below a
   0.7 knee (-3.1 dBFS) and asymptotic to full scale above it:
   `k + (1-k)*tanh((|x|-k)/(1-k))`.  `tanh'` is 1 at the origin, so value and
   slope are both continuous at the handover.  WebAudio hard clips at +/-1
   anyway, so this is strictly better than what happened before and inaudible
   until it engages.

Both live in the project file next to `bpm`, and in a **Project Settings**
dialog off the main menu.  -9 dB and a 0.7 knee are a pair, not two guesses: a
patch peaking at full scale lands at 0.355, comfortably below the knee, so
headroom alone handles the ordinary case and the clip only catches resonance and
feedback.  `test/output.js` asserts exactly that, plus transparency, bounds,
monotonicity, odd symmetry and slope continuity.

Verified: every test graph is identical to the tree before the change **up to
the removed constant**, to 3-5e-8 relative -- the rounding of the single f32
multiply that used to apply it.  The graph DSP is untouched.

Deliberately rejected: dynamic normalization by active voice count.  It trades
level jumps for pumping, and it means pressing a key ducks the notes already
sounding.  Someone who wants that wants a limiter.

### Done: Step 1 -- the default domain is mono

`MIDIIn` declares `polySource: 'midi'`; `VoiceDomains` defaults every component
to `ctx.mono` and gives the global MIDI pool to whichever merged domain a MIDI
In roots.  Voices now reach exactly what a note source can reach.

The mono pool is built *identically* to the MIDI pool -- same voice count -- and
is mono only because no note is ever delivered to it, so voice 0 (the kept one)
is the only one active.  A genuinely narrower pool would be a trap: components
size their per-voice state from `ctx.voices.length` in their constructor, and
would come up short the moment an edit moved one into a polyphonic domain.

Results:

 - the psi-test failure is gone, and `test/voices.js` pins it: on a patch with
   no note source, pressing two MIDI keys used to take the peak from 0.4386 to
   0.6913 and leave it there.  It now changes **nothing** -- same checksum.
 - `VoiceSum` narrows for real.  Everything after a collapse runs in one voice
   instead of N, so the shared effect tail costs what it should: **1.17-1.27x**
   on the `poly` graph and **1.13-1.23x** on `heavy`.  Mono-only graphs are
   unchanged (their spread across runs is wider than any difference).
 - the immortal voice went with the root cause, as predicted -- nothing
   downstream of a collapse can mark a MIDI voice live any more, so the
   envelope's release is what holds it, which is what should hold it.

One deliberate audio change: a mono source feeding a poly domain now broadcasts
its voice 0 rather than running an independent copy per voice.  That is what
"mono" means, and it is the only difference the A/B finds beyond the master
trim.

Two smaller things fell out.  `VoicePool.processOutputs` now skips inactive
voices -- with a second pool the scan was pure waste 7 times in 8 -- and while
skipping them, sends the note-off for anything a voice was still holding when it
went away.  That was a hung note on the device before.

`KeyTrack` is the one component that reads the voice's note directly when its
`freq` is unwired.  In a patch with no note source it now reads the mono pool
and sees no note -- which its own `0 < lastFreq ? ... : 1` already handles by
tracking nothing.  Downstream of a MIDI In, where it is normally used, it is
unchanged.

### Done: voice-divergent components join a domain on demand

Mono-by-default regressed one thing, found in `dim-wav-org.skwerl`: a Random LFO
modulating a per-voice Gain Pan runs mono, so every voice gets the same
"random" value broadcast.  Before Step 1 it worked by accident -- everything was
poly, and `RandomWalk` has a per-voice seed.  Taint only flows forward from a
note source, and nothing on a Random LFO's face can carry it, so there was no
patching that fixed it.

The rule: two kinds of poly root, not one.

| flag | meaning |
|---|---|
| `polySource` | *creates* voices; taints forward (MIDI In, Piano Roll) |
| `perVoice` | *diverges* across voices; joins a domain it can reach |
| `collapse` | ends a domain (Voice Sum, Note Gate) |

A `perVoice` component that forward-reaches exactly one domain adopts it, and
ordinary forward taint carries the chain between the two along.  Repeated to a
fixed point, since promoting one can bring a domain within reach of another.

`perVoice` is deliberately a **short list** -- `RandomWalk` and `Noise`, plus
`VoiceSpread` when it exists.  It is not "has per-voice state"; it is "diverges
in a way worth paying the voice count for".  `PVDRShift` and `STFTShift` seed a
phase vocoder per voice and are excluded: they diverge only in
phase-randomisation detail and are among the most expensive components there
are.

What falls out for free:

 - **A plain LFO is not promoted.**  It renders the same value in every voice,
   so N copies would cost N times as much for an identical result.
 - **The opt-in is a patch cable.**  To make a plain LFO per-voice, patch a
   `VoiceSpread` into it: the Spread is `perVoice`, joins the domain, and the
   taint takes the LFO with it.
 - **Library compounds need no re-authoring.**  The divergent leaf is inside, so
   a Random LFO just works -- and the clock (`SyncPhase`) upstream of the
   divergence correctly stays mono.
 - **Reaching only a mono target promotes nothing.**  `dim-wav-org`'s second
   Random LFO feeds the Delay past the Voice Sum and stays mono, as it should.

The opt-out is `shared`, per instance, on the context menu and carried by an
enclosing compound the way `disabled` is -- one wobble across the whole chord
rather than a different one per note.

**Two domains is refused, not guessed.**  One instance cannot hold per-voice
state for two pools, so it stays mono and `ctx.warn` reports it by name through
a new `warn` port message to the status bar.  Reported once, on the edit that
causes it -- analysis runs on every shape change and a patch left that way must
not warn on each.  An audit of all 65 components found ~12-19 that reason across
the voice axis, plus seven engine blockers and a UI layer with no concept of a
domain, which is why concatenating pools was rejected in favour of this.

### Done: allocation follows the domain

`allocBuf` sized every buffer from `ctx.voices.length` at *construction*, before
analysis had decided anything, and components sized their own per-voice state
the same way.  Measured, that was not cheap:

| per voice | at 8 voices | at 64 |
|---|---|---|
| `Delay` | 4.00 MiB | 32 MiB | 256 MiB |
| `Reverb` | 1.00 MiB | 8.2 MiB | 65 MiB |
| `FilterSVF`, `CombFilter`, `Phaser` | ~0 | ~0 | ~0 |

A fixed global maximum is worst exactly where per-voice cost is highest -- 64
voices would be a quarter of a gigabyte for one Delay -- so the width comes from
the domain instead.  `AudioComponent._build` scopes `ctx.voices` to the
component's own pool the way `BufferEngine` does per block, so a component still
sizes itself from `ctx.voices.length`; `resize` rebuilds it when, and only when,
analysis moves it to a domain of a different width.  That let the **mono pool
narrow to one voice**, which is where the memory comes back:

| a mono osc -> delay -> reverb -> out | DSP state |
|---|---|
| before | 40.2 MiB |
| after | **5.0 MiB** |

All eight A/B graphs stayed bit-identical through it.

Three things this turned up:

 - **`onAddConnection` caches the source's `outBuf` by value**, so a rebuild
   leaves every consumer holding a stale arena view.  `_resizeComponents`
   re-points them all whenever anything was rebuilt.
 - **A rebuild destroys DSP state.**  Fine for a delay line, not for the
   `Sampler`'s recording, which is user data the project holds no copy of -- so
   a node may define `setVoices(ctx)` and resize only its per-voice state
   instead.  `Sampler` does.
 - **The `ctx.debug` NaN scan was checking the wrong side of a disabled
   component**: its inputs are never transferred into (the plan writes its
   *outputs*, from port values or through a bypass), and an enum input has no
   buffer at all, so the scan threw on any disabled component with one.  It now
   checks outputs when disabled and both when not, and the whole suite passes
   with it on -- `DEBUG=1 npm test`.

### Done: Step 2 -- domains with a width and a parent

A `VoicePool` gained `parent` and `stack`, and `voiceMap(src, dst)` replaced the
`srcMono` boolean with a voice index map -- `null` for one pool (and only then
may audio alias), `v / N` widening, `v * N` narrowing, all zeros for unrelated
domains.  One indexed load per voice in place of a branch, built once at compile
time.  Bit-identical, which `test/ab.js` is there to prove.

| | |
|---|---|
| `VoiceStack(N)` | child pool, width = parent x N; voice `v` <- parent `v/N` |
| `VoiceSpread` | spreads `min`..`max` across the stack (or the domain) |
| `VoiceSum(all)` | collapses to mono, as before |
| `VoiceSum(stack)` | folds each stack group onto the level above |

Two notes into a Stack(8) gives 16; summing the stack returns 2, not 1.

A stacked pool's voices are **proxies** onto the parent's, not copies: `gate`,
`freq`, `vel` and `active` read through, and `live` writes back so an envelope
in a stacked voice still holds its parent alive.  Nothing is copied per block.

`VoiceStack` belongs where the voice *begins* -- between the note and the
oscillator -- so the oscillators themselves are per stack voice:

    MIDI In.freq -> Voice Stack.signal -> Phase Gen.freq -> ... -> Voice Sum

Stacking after the oscillator only makes identical copies, which is level and
nothing else.  (The first version of this component had only an `audio` pair,
which made exactly that mistake unavoidable.)

Both the stack count and the sum's mode are **structural**: they decide how wide
a domain is, so they are face values that re-analyze the graph rather than wired
inputs that could be modulated.

`STACK_CAP` is 64 **sounding voices** per domain, and going past it
**refuses the widening** rather than clamping it -- clamping would quietly
change how many voices a patch has, and being visible is the point.  Reported by
name, like a domain conflict.

It counts voices rather than slots because the first version counted slots and
that made a Voice Stack's own maximum unreachable.  A pool carries twice its
polyphony in slots so a released voice can ring while a new one starts, so a
stack of 16 over the MIDI pool is 8 x 16 = 128 slots -- over a 64-*slot* cap, so
`dim-wav-org-2.skwerl` had its stack refused and its domain silently stayed one
voice wide.  Both symptoms reported (one voice heard, one trace on the scope)
were that.  A single stack is now bounded by its own maximum; the cap is what
stops a *chain* of them.

The consequence to watch: 64 voices is 128 slots, and a `Delay` in a domain that
wide is 512 MiB.  Nothing stops that yet -- the discipline is to collapse before
the shared effects, and the honest guard would be a per-domain memory budget
rather than a voice count, since per-voice cost differs by four orders of
magnitude between components.

Also fixed while here: the pools analysis creates were built and never ticked,
so a MIDI Out downstream of a Piano Roll never sent anything.  They now get the
note relay (`processPools`) and a note listener.

### Next

The voice work is done.  What is left from the audit, in rough order of value:

 - **The UI has no concept of a voice domain.**  Scopes pick a trace with
   `ctx.lastVoice`, but every knob ring, filter response curve and envelope
   overlay reads voice 0 unconditionally -- `_actual` is `dst[0]`.  So a filter
   curve draws voice 0's cutoff beside a scope tracing the voice you just
   played.  Pointing `_actual` at `ctx.lastVoice` costs nothing and makes every
   single-value display follow the note.  Showing more than one voice
   meaningfully is harder; `SignalScope`'s `showAll` is the shape that works.
 - **`voiceless`**, the fourth flag.  `BeatSeq` is deliberately a component with
   no voice of its own (see Audio_Component_Interface.md), but the engine cannot
   know that, so forward taint can drag it -- and everything downstream of it --
   into a poly domain.  MIDI gate -> Beat Seq -> Sampler runs eight samplers
   where the Beat Seq already collapsed the decision to one.
 - **Domain typing.**  "Voices must not flow where they should not" would mean a
   cross-domain connection is legal only through an adapter.  Today an unrelated
   pool silently broadcasts voice 0, which is arbitrary rather than
   wrong-by-construction.
 - `util.js` <-> `LUT.js` is a circular import that works only by load order:
   entering through `LUT.js` first throws.
 - Enum inputs can never be wired (`allocBuf` returns nothing and `connect`
   refuses), so `_accEnum`'s conversion branches are unreachable.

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
