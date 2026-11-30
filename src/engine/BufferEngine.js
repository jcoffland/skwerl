// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import LogScaler    from './LogScaler.js'
import {modModeOf} from './portConfig.js'
import LinearScaler from './LinearScaler.js'
import {curve, posOf, valueAt, isLinear, rest} from './portCurve.js'
import {voiceMap}   from './VoicePool.js'
import {fastSqrt}   from '../algo/util.js'
import {portType}   from './portType.js'
import TYPES, {typeOf} from './portTypes/index.js'
import {portVal}    from './portTypes/util.js'
import {rampBase}   from './portRamp.js'
import {CLOCK}      from './ProfileClock.js'


// RMS at which a voice still counts as sounding.  What AudioOut used to apply
// to the whole bus.
const LIVE_RMS = 1 / 60

// Nothing a curve is built from may be absent: what a missing one produces is
// not a wrong number but a NaN, and a NaN in a port curve is a NaN in the bus.
const finite = x => isFinite(x) ? x : 0

// Does this component add what arrives at an input to something else?  A
// mixer adds its inputs to each other, an Audio Out (`hold`) and a Voice Sum
// (`collapse`) add the voices together.  That is what a mono source must not be
// broadcast into -- see VoicePool.voiceMap.  Only a `summable` type: nothing
// sums modulation or a note, and a Math in `add` mode is a mixer as well but
// says so in a port rather than in its config, so there is nothing static to
// read.
const summed = (cfg, type, collapses = cfg.collapse) =>
  !!TYPES[type]?.summable && !!(cfg.mix || cfg.hold || collapses)


// What a connected signal does to a port.  `raw` is the wire itself: the value
// in the port's own units, clamped to its range, with the control ignored --
// which is also all a port with no control can do.  The other two are the
// control's, and differ only in what the signal moves and from where:
//
//  - `offset`  moves the control by up to `mod` of its travel, either way
//  - `scale`   moves it between where the port rests and where it is set
//
// Both are `base + signal * depth` along the port's curve, so one path serves
// them (see _buildScaler).  Absent, a port with a depth is an offset and one
// without is raw, which is what every project made before modes holds.
const modeOf = cfg => modModeOf(cfg.mod, cfg.modMode)


// Never repeats, not even across the BufferEngines a rebuild throws away, so a
// stale set of step ids can never be mistaken for the current one.
let nextPlanVersion = 1

// ...and the same for blocks, which is what a ramp counts whether it has
// already been worked out in (see portRamp).
let nextBlock = 1


// Fraction of the real time a block covers that the profiling clock must have
// seen pass.  Below it the clock worker was starved and every reading taken
// against it is short, so the whole report is dropped rather than believed.
const CLOCK_LIVE = 0.5

// Share of a block one component has to take, in a single block, to have
// spiked.  A dropout comes from a block like that rather than from the mean.
//
// Counted rather than kept as a maximum: the worst single block a step ever
// sees is whatever the OS happened to preempt it with, which lands on any step
// at random.  A component that really spikes does it over and over -- on every
// voice it allocates, every hop an FFT crosses -- so the count separates the
// two and a maximum cannot.
const SPIKE_SHARE = 0.25


// An unrecognized scale silently maps linearly, which sounds plausible and is
// wrong -- how `ratio` went unnoticed.  Warn once per name; this only runs when
// a port's config changes, never per block.
const warned = new Set()
const warnScale = scale => {
  if (warned.has(scale)) return
  warned.add(scale)
  console.warn(`Audio: unknown port scale '${scale}', treating as linear`)
}


export default class BufferEngine {
  constructor(ctx) {
    this.voices = ctx.voices
    this.log    = new LogScaler
    this.lin    = new LinearScaler
    this.plan   = null    // built on demand; see invalidate()
    this.prof   = null    // per step costs, while profiling is on
    this.planVersion = 0  // set by every compile, so a report can name its steps
    this.rate    = ctx.rate
    this.blk     = 0      // this block's number (see nextBlock)
    this.blockUS = _BLOCK_ / ctx.rate * 1e6
    this.spikeUS = this.blockUS * SPIKE_SHARE
  }


  // The graph's shape changed, so the plan no longer describes it.  Deferred
  // rather than rebuilt here: one edit is often several commands (deleting a
  // component takes its connections with it), and this way they cost one
  // compile between them, on the block that needs it.
  invalidate() {
    this.plan = this.back = this.order = this.prof = null
    this.breaks = null
  }


  // Lower the graph to a flat, ordered list of steps.  Everything that follows
  // from the shape alone -- the order, which buffer feeds which port, the
  // transfer each connection needs -- is settled here once, instead of being
  // re-derived 375 times a second.  A knob move or a data edit changes none of
  // it, so neither invalidates the plan.
  compile(sinks, components, ctx) {
    this.components = components
    const visited   = new Set()
    const steps     = []

    // Put every aliased input back before deciding again: the previous plan may
    // have pointed one at an upstream output, and this one may not.
    for (const comp of components.values()) Object.assign(comp.inputs, comp.owned)

    // The reverse pass walks the same order backwards, so its descriptors are
    // built alongside the steps rather than derived from them.
    const back  = []
    const byId  = new Map()
    const order = []      // the same components, for findBad's report

    // Declared cuts.  A Block Delay's output is last block's input, so nothing
    // upstream of it has to have run first -- that is the whole of how it cuts
    // a cycle.  Its step goes at the FRONT of the plan, where the input buffer
    // still holds last block's samples, so the delay is exactly one block
    // wherever the reader and the writer end up (see audio/BlockDelay.js).
    //
    // Three lists and not one: `order` is what findBad walks to name a
    // component in the order the plan ran them, and `back` is what measure()
    // walks BACKWARDS.  Both have to agree with the plan, so the front pass
    // keeps its own of each and all three are joined the same way at the end.
    const front = [], frontOrder = [], frontBack = []
    const delays = []
    const queued = new Set()

    // ...and the undeclared ones.  A component is in `visited` from the moment
    // the walk enters it and in `done` once its step is out, so an edge onto
    // one that is visited-but-not-done points at an ancestor still on the
    // stack: a BACK edge, and the only kind the plan pays for.  An edge onto a
    // finished component is a cross edge and costs nothing -- reporting those
    // too would flag most of a wide graph (see implicitBreaks).
    const done   = new Set()
    const breaks = []

    const visit = (comp, from, port) => {
      if (!comp) return

      // Only while it is ON.  Switched off it is a wire (its input bypasses
      // into its output), so it cuts nothing and the walk goes through it --
      // which puts the loop back exactly as it was before the delay was added,
      // implicit break and all.
      if (comp.config.blockDelay && !comp.disabled) {
        if (!queued.has(comp.id)) {queued.add(comp.id); delays.push(comp)}
        return
      }

      if (visited.has(comp.id)) {
        if (!done.has(comp.id) && from)
          breaks.push({srcId: comp.id, dstId: from.id, port})
        return
      }

      visited.add(comp.id)
      comp.visitDeps((dep, p) => visit(components.get(dep), comp, p))
      emit(comp, steps, order, back)
    }

    const emit = (comp, steps, order, back) => {
      steps.push(this._step(comp, ctx))
      order.push(comp)
      done.add(comp.id)

      const b = this._backStep(comp, ctx)
      back.push(b)
      byId.set(comp.id, b)
    }

    for (const comp of sinks)
      if (!comp.disabled) visit(comp)

    // The delays, after the walk that found them.  Their dependencies are
    // walked HERE and not skipped: a producer reachable only through a delay --
    // the summing node of a comb, whose one path to a sink is the delay itself
    // -- would otherwise never reach the plan and never fill anything.
    //
    // Discovery order, because the walk runs upstream: a delay reading another
    // delay is met first, and it has to copy before that one overwrites.  The
    // list grows as those dependencies turn up more of them, so it is indexed
    // rather than iterated.
    for (let i = 0; i < delays.length; i++) {
      const comp = delays[i]
      visited.add(comp.id)
      comp.visitDeps((dep, p) => visit(components.get(dep), comp, p))
      emit(comp, front, frontOrder, frontBack)
    }

    const allBack = frontBack.concat(back)

    // Resolved after the walk so a feedback edge finds its target too
    for (const b of allBack)
      for (const e of b.edges) e.carry = byId.get(e.srcId)?.carry ?? null

    this.back   = allBack
    this.order  = frontOrder.concat(order)
    this.breaks = breaks
    this.planVersion = nextPlanVersion++
    return this.plan = front.concat(steps)
  }


  // Where the plan reads last block's buffer without having been asked to: one
  // entry per edge the walk had to come back on, as {srcId, dstId, port}.  What
  // a Block Delay in that loop would make explicit (see compile).
  //
  // Empty until the plan is built, and rebuilt with it -- so a reader asks
  // after a compile, which is what planIds() does as well.
  implicitBreaks() {return this.breaks ?? []}


  // sinks/components are passed rather than held, so an array replaced upstream
  // (onDelComponent rebuilds `sinks`) can never leave a stale reference here.
  process(sinks, components, ctx) {
    const plan = this.plan ?? this.compile(sinks, components, ctx)
    this.blk   = nextBlock++
    if (ctx.clock) return this._profile(plan, ctx)

    for (let i = 0; i < plan.length; i++) plan[i](ctx)
  }


  // The same walk, timed.  A second loop rather than a branch in the first one:
  // profiling is off almost always, and that path must not pay for it.
  //
  // One clock read per step, reused as the next step's start, so a component's
  // cost is a single subtraction.  The clock wraps, which `| 0` handles for any
  // difference shorter than half its range -- these are microseconds apart.
  _profile(plan, ctx) {
    const p     = this.prof ?? this._newProfile(plan.length)
    const clock = ctx.clock
    const block = p.block
    const start = Atomics.load(clock, CLOCK)
    let prev    = start

    for (let i = 0; i < plan.length; i++) {
      plan[i](ctx)
      const t  = Atomics.load(clock, CLOCK)
      block[i] = (t - prev) | 0
      prev     = t
    }

    // Real time the clock saw pass between block starts, against which its own
    // liveness is judged in profile().  Kept whether the block is used or not.
    if (p.spans++) p.wall += (start - p.last) | 0
    p.last = start

    // More than a whole block of wall time means the audio thread was preempted
    // partway through.  That time went somewhere else, so charging it to
    // whichever component happened to be running would be a lie.
    if (this.blockUS < ((prev - start) | 0)) return

    for (let i = 0; i < plan.length; i++) {
      p.times[i] += block[i]
      if (this.spikeUS < block[i]) p.spikes[i]++
    }

    p.blocks++
  }


  _newProfile(n) {
    return this.prof = {
      times:  new Float32Array(n),      // summed us, divided out on report
      spikes: new Float32Array(n),      // blocks over SPIKE_SHARE of one block
      block:  new Float32Array(n),      // this block, held back until it counts
      report: new Float32Array(2 * n),  // [means..., spikes...]
      blocks: 0,   // blocks accumulated
      spans:  0,   // blocks seen, counted or not
      wall:   0,   // us the clock saw pass over those
      last:   0,   // clock at the previous block start
    }
  }


  // Mean microseconds per block for each step since the last call, and the
  // fraction of those blocks it spiked in, as the bytes to send.  A fraction
  // rather than a count so the reader needs to know nothing about how many
  // blocks went into it.
  //
  // Null while there is nothing to report, and null where the clock saw far
  // less time pass than the blocks it was timing -- its worker was starved, so
  // every reading it gave is short.
  profile() {
    const p = this.prof
    if (!p?.blocks) return null

    const n     = p.times.length
    const alive = p.spans * this.blockUS * CLOCK_LIVE <= p.wall

    for (let i = 0; i < n; i++) {
      p.report[i]     = p.times[i] / p.blocks
      p.report[n + i] = p.spikes[i] / p.blocks
      p.times[i]      = 0
      p.spikes[i]     = 0
    }

    p.blocks = p.spans = p.wall = 0
    if (!alive) return null

    return p.bytes ??= new Uint8Array(p.report.buffer)
  }


  // Which component each slot of a report belongs to, by the path the UI knows
  // it as.  Only ever asked for when the plan has been recompiled.
  planIds() {return this.order?.map(comp => comp.id) ?? []}


  // One component's work with its ports already resolved.  The closure holds no
  // decision that the graph could have made for it.
  _step(comp, ctx) {
    const ins      = comp.inputs
    const outs     = comp.outputs
    const cfg      = comp.config
    const pool     = comp.pool || ctx.mono
    const disabled = comp.disabled
    const xfers    = []

    // Every stack level between this domain and the mono root, multiplied --
    // what a collapse to one voice folds together (see VoicePool.voiceMap).
    let stacks = 1
    for (let p = pool; p; p = p.parent) stacks *= p.stack

    // A disabled component's outputs hold their own port values -- except where
    // an input bypasses into one, which the transfers below overwrite.
    const fills = disabled
      ? Object.keys(outs).map(p => [outs[p], cfg.outputs[p]]) : []

    for (const port of Object.keys(ins)) {
      let dst    = ins[port]
      let dstCfg = cfg.inputs[port]

      if (disabled) {
        if (!dstCfg.bypass) continue
        dst    = outs[dstCfg.bypass]
        dstCfg = cfg.outputs[dstCfg.bypass]
      }

      const xfer = this._transfer(comp, port, dst, dstCfg, pool, !disabled)
      if (xfer) xfers.push(xfer)
    }

    return ctx => {
      // Scope processing to this component's voice domain
      this.voices   = pool.voices
      ctx.voices    = pool.voices
      // `current`, not `lastVoice`: a stacked pool has no allocation of its own
      // and follows its parent's (see VoicePool.current)
      this.current  = pool.current   // the voice a subscribed port names
      ctx.lastVoice = pool.current
      ctx.nVoices   = pool.nVoices
      ctx.stack     = pool.stack   // 1 unless a Voice Stack widened this domain
      ctx.stackAll  = stacks       // ...and every level above it as well

      for (let i = 0; i < fills.length; i++)
        this._fill(fills[i][0], fills[i][1])

      for (let i = 0; i < xfers.length; i++) xfers[i]()

      // No write-back: `lastVoice` is the pool's own record of what it
      // allocated, and no component sets ctx.lastVoice -- copying it out again
      // was a round trip, and for a stacked pool it would overwrite a value
      // that is derived rather than owned.
      if (!disabled) comp.process(ins, outs, ctx)

      if (ctx.debug) this._check(comp, disabled)
    }
  }


  // What one input port does each block.  Null when there is nothing left to do
  // once the shape is known.
  _transfer(comp, port, dst, dstCfg, pool, canAlias) {
    const ins = comp.inputs
    let {con, outBuf: src, outCfg: srcCfg} = comp.sourceAt(port) || {}

    // A wired `note` input feeds this component's own note LANES: a port tagged
    // `note: '<lane>'` and not wired itself takes that lane from the bundle.
    // One wire from a note source therefore reaches gate, freq, vel and pres at
    // once, which is the whole point of the type -- and it is the ordinary
    // conversion doing it, since `note.readChan` reads the lane the
    // DESTINATION's spec names (see portTypes/note.js).
    //
    // A port wired directly still wins, so a patch may take the bundle and
    // override one lane of it -- a transposed pitch against the same gate.
    if (!src && dstCfg.note && port != 'note') {
      const bundle = comp.sourceAt('note')

      if (bundle && portType(bundle.outCfg) == 'note')
        ({con, outBuf: src, outCfg: srcCfg} = bundle)
    }

    // Where this port's modulation departs from, as a signal rather than the
    // number on the knob: the levels OUTSIDE it folded into one position, or a
    // base wired straight onto it.  Resolved HERE, at compile time, so a port
    // with neither is the code it always was and costs nothing.
    const wired = comp.bases.get(port)?.outBuf
    const fold  = this._fold(comp, port, dstCfg, pool) ??
      (wired ? () => wired : null)

    const srcType = srcCfg && portType(srcCfg)
    const dstType = portType(dstCfg)

    // The modules behind the two, resolved once here: what a conversion does is
    // the types' business, and picking them per block was a chain of string
    // comparisons (see portTypes/).
    const srcT = srcCfg && typeOf(srcCfg)
    const dstT = typeOf(dstCfg)

    // A type may refuse a source outright rather than convert it: which lane of
    // a note a bare signal meant is not a question the wire can answer (see
    // audio/NoteJoin.js).  The wire stays in the graph -- it is the user's --
    // and the port sits at rest, exactly as it does with nothing wired at all.
    if (src && dstT.accepts && !dstT.accepts(srcType, srcCfg)) {
      console.log(`Cannot wire a ${srcType} into ${comp.id}.${port}, ` +
        `which is a ${dstType}`)
      con = src = undefined
    }

    const srcComp = con && this.components.get(con.srcID)

    // The pool of the PORT the wire left by, which is the component's own for
    // everything but a source that roots a domain per output (see
    // AudioComponent.poolFor).  Reading the component's would give two lanes of
    // a Lanes the same width, and a note would land on the wrong voice.
    const srcPool = srcComp?.poolFor(con.srcPort) ?? srcComp?.pool

    // Where each of this component's voices reads from in the source's.  Null
    // means the same set of voices -- they line up and go idle together, so an
    // audio input can simply BE the source's buffer.  See VoicePool.voiceMap.
    const map = srcComp
      ? voiceMap(srcPool, pool, summed(comp.config, dstType)) : null

    // Only needed alongside a map: two different sets do not go idle together,
    // so whether the SOURCE is running a voice has to be checked as well.
    const srcVoices = map ? srcPool.voices : null

    // A pulse is cleared the block after it arrives, whatever the port does
    const pulse = () => {
      if (dstCfg._pulse) {
        dstCfg._pulse = false
        dstCfg.value  = 0
      }
    }

    // An enum is not a buffer: it is resolved into ins[port] as a plain value
    if (dstType == 'enum') {
      const tmp = {connected: con != null}

      return () => {
        if (src)
          dstT.acc(this, tmp, src, srcT, dstCfg, map, srcVoices, null, srcCfg)
        else this._fill(tmp, dstCfg)

        ins[port] = tmp.value
        pulse()
      }
    }

    // Whether a port is wired is a fact about the graph, not about this block
    dst.connected = con != null

    // Same shape, one voice domain, nothing to apply on the way in: the
    // destination can simply BE the source's buffer.  No component writes to an
    // input (checked across src/audio), so there is nothing a copy would
    // protect.  A `scaled` type is out -- a curve has to be written somewhere.
    //
    // Not when disabled: there the target is the bypass OUTPUT, which downstream
    // components already hold by reference, so it has to be written into.
    if (canAlias && src && !map && !fold && srcType == dstType && dstT.alias) {
      ins[port]     = src
      src.connected = true
      return pulse
    }

    // Nothing wired: the port is its base, or the constant it always was
    if (!src)
      return fold ? () => {this._copy(dst, fold(), dstCfg); pulse()}
        : () => {this._fill(dst, dstCfg); pulse()}

    // Does every voice of this port hold one value for the whole block?  A
    // component may read `.constant` to hoist per-sample work it would
    // otherwise redo 128 times for the same answer -- see ADSREnvelope.  A
    // scalar source is one value per voice by construction; anything else is
    // as constant as what feeds it, and a curve maps a constant to a constant
    // so the scaler cannot break it.
    //
    // A based port is as constant as its base AND its source: the base is a
    // knob's position, and a knob that is not moving leaves this port as
    // hoistable as it was without one.  A type that takes no base -- audio --
    // reduces to the source's own answer.
    //
    // Nothing is obliged to read it: the buffer is filled either way, which is
    // what lets components opt in one at a time.
    const srcConst = srcType == 'scalar'

    // Which accumulate this port needs is the destination type's, and it reads
    // the source through the source type's -- so neither knows anything about
    // the other's shape (see portTypes/).
    //
    // A knob ramping to a new value is a base too, moving along the travel
    // (see portRamp) -- except raw, where the wire is the value and the knob
    // has no say.
    return () => {
      const base = fold ? fold()
        : modeOf(dstCfg) != 'raw' ? this._ramp(dstCfg) : null

      dst.constant = (!base || base.constant === true) &&
        (srcConst || src.constant === true)
      dstT.acc(this, dst, src, srcT, dstCfg, map, srcVoices, base, srcCfg)
      pulse()
    }
  }


  // The layers over a port, folded into the base its own modulation departs
  // from.  Null where there are none, which is every port that is not a
  // compound's face knob driven from outside.
  //
  // From outside, a face knob is a knob like any other: a value, a depth and
  // one of the modes decide where it sits, and where it sits IS the base of the
  // port behind it -- as a POSITION along that port's travel, which is the
  // space modulation is applied in everywhere else (see `_span`).  So an
  // external modulation MOVES the knob rather than being summed alongside
  // whatever the compound wires inside itself, and neither displaces the other.
  //
  // Recursive by construction: level after level, each level's value placed on
  // the travel of the level beneath it.  A face on a face narrows again, and
  // the outermost value is carried inward through every travel in turn.
  //
  // A STILL layer is folded once for the block rather than once a sample.  A
  // knob whose modulator is not moving is one position, and `constant` already
  // says which those are.
  _fold(comp, port, dstCfg, pool) {
    const layers = comp.layers(port)
    if (!layers) return null

    const dst   = comp.baseBuf(port)
    const steps = layers.map((s, i) => {
      const srcComp = this.components.get(s.con.srcID)
      // The PORT's pool, as everywhere a source's width is read (see _step)
      const srcPool = srcComp?.poolFor(s.con.srcPort) ?? srcComp?.pool
      const map     = srcComp ? voiceMap(srcPool, pool, false) : null

      return {
        cfg:       s.spec ?? dstCfg,
        // The travel the level BENEATH takes this one's value as a position on
        under:     curve(layers[i + 1]?.spec ?? dstCfg),
        src:       s.outBuf,
        srcT:      typeOf(s.outCfg),
        map,
        srcVoices: map ? srcPool.voices : null,
      }
    })

    return () => {
      let moving = false

      // The knob's own state moves while the patch runs and never recompiles
      // the plan, so what a layer comes to is decided here and not above.
      for (let k = 0; k < steps.length; k++) {
        const st = steps[k]
        st.scale = this._scaler(st.cfg)
        st.raw   = modeOf(st.cfg) == 'raw'
        st.pub   = st.cfg._subscribed ? this._pub(st.cfg) : null
        if (st.src.constant !== true && st.srcT.name != 'scalar') moving = true
      }

      // The outermost knob is the one whose own value counts, so its ramp is
      // the one that moves the chain (see _layer)
      const top = steps[0]
      top.ramp  = this._ramp(top.cfg)?.[0]
      if (top.ramp) {
        top.c  = curve(top.cfg)
        moving = true
      }

      for (let vo = 0; vo < this.voices.length; vo++) {
        const live = this.voices[vo].active

        for (let k = 0; k < steps.length; k++) {
          const st = steps[k]
          const sv = live ? this._srcVoice(vo, st.map, st.srcVoices) : -1

          st.sv   = sv
          st.lane = 0 <= sv ? st.srcT.readChan(st.src, sv, 0, st.cfg) : null
          st.val  = 0 <= sv ? st.srcT.readOne(st.src, sv, st.cfg) : 0
        }

        if (!live) {
          for (let k = 0; k < steps.length; k++)
            if (steps[k].pub) steps[k].pub[vo + 1] = NaN
          continue
        }

        const p = this._layer(steps, 0)

        // What a control watching a face knob reads: where that knob came to,
        // in its OWN units -- smoothed per voice, exactly as a wired port's
        // live value is (see portTypes/signal.js).  Nothing else publishes it:
        // the knob has no port of its own in the graph any more.
        for (let k = 0; k < steps.length; k++) {
          const st  = steps[k]
          if (!st.pub) continue
          const was = st.pub[vo + 1]
          st.pub[vo + 1] = isFinite(was) ? was + 0.15 * (st.v - was) : st.v
        }

        if (!moving) {dst[vo].fill(p); continue}

        dst[vo][0] = p
        for (let i = 1; i < _BLOCK_; i++) dst[vo][i] = this._layer(steps, i)
      }

      // A pulse is cleared the block after it arrives, here as anywhere else --
      // after the block that used it, or a face button would stay pressed
      for (let k = 0; k < steps.length; k++) {
        const cfg = steps[k].cfg
        if (cfg._pulse) {cfg._pulse = false; cfg.value = 0}
      }

      dst.constant = !moving
      return dst
    }
  }


  // One sample of a layer chain: each level's value, placed as a position on
  // the travel of the level beneath it, which is where that level's own
  // modulation departs from.  The outermost has no base and so departs from its
  // own knob; every one after it departs from the level above.
  //
  // The cases are `portTypes/signal.js`'s, because a layer is exactly what that
  // port would have done with the same source: a voice the source is not
  // running leaves the knob where it is set, and `raw` takes the wire whole.
  _layer(steps, i) {
    let p = 0

    for (let k = 0; k < steps.length; k++) {
      const st = steps[k]
      const x  = st.sv < 0 ? null : (st.lane ? st.lane[i] : st.val)

      const r = k == 0 && st.ramp

      st.v = r ? (x == null ? valueAt(st.c, r[i]) : st.scale.oneAt(x, r[i]))
        : k == 0 ? (x == null ? portVal(st.cfg) : st.scale.one(x))
        : st.scale.oneAt(x == null ? (st.raw ? p : 0) : x, p)

      p = posOf(st.under, st.v)
    }

    return p
  }


  // Debug only, and off by default.  Checks every port rather than interleaving
  // with the transfers, so a bad input reports after all of them rather than at
  // the first -- the same faults, in a different order.
  _check(comp, disabled) {
    // A disabled component's inputs are never transferred into: the plan writes
    // its OUTPUTS instead, from each port's own value or through a bypass.  So
    // those are what there is to check, and its inputs still hold whatever they
    // held -- for an enum, nothing at all, since the value the transfer would
    // have resolved is the whole of it.
    if (!disabled)
      for (const port in comp.inputs) {
        this._checkBuffer(comp.id, port, 'input', comp.config.inputs[port],
          comp.inputs[port])
        this._checkConstant(comp.id, port, comp.config.inputs[port],
          comp.inputs[port])
      }

    for (const port in comp.outputs) {
      this._checkBuffer(comp.id, port, 'output', comp.config.outputs[port],
        comp.outputs[port])
      this._checkConstant(comp.id, port, comp.config.outputs[port],
        comp.outputs[port])
    }
  }


  // A port declaring `constant` that is not one would let a consumer hoist work
  // it should have redone, and the only symptom would be that it sounds wrong.
  // So the claim is checked wherever the NaN scan already walks the buffers.
  _checkConstant(id, port, cfg, buf) {
    if (!buf?.constant) return

    // A type with no lanes is one value a voice, so it cannot fail this
    const type = typeOf(cfg)
    if (!type.lanes) return

    for (let vo = 0; vo < this.voices.length; vo++) {
      if (!this.voices[vo].active) continue

      for (let ch = 0; ch < type.lanes; ch++) {
        const b = type.at(buf, vo, ch)

        for (let i = 1; i < b.length; i++)
          if (b[i] !== b[0]) {
            console.debug(id, port, {vo, ch, at: i, was: b[0], is: b[i]})
            throw TypeError(`Port ${id}.${port} claims constant and is not`)
          }
      }
    }
  }


  // Anything a component should never have written.  `n` samples of each run:
  // 1 for the eager check, which runs on every port of every component, and the
  // whole block for the scan that has already been told there is one to find.
  //
  // isFinite, not isNaN: x/0 is Infinity, which stays a number all the way to
  // the first accumulator that adds it to itself.
  _isBadBuffer(cfg, buf, voices, n = 1) {
    const type = typeOf(cfg)
    if (!type) return true

    for (let vo = 0; vo < voices.length; vo++)
      if (voices[vo].active && type.bad(buf, vo, n)) return true

    return false
  }


  _checkBuffer(id, port, type, cfg, buf) {
    if (this._isBadBuffer(cfg, buf, this.voices)) {
      console.debug(id, port, {cfg, buf})
      throw TypeError(`Bad ${type} buffer`)
    }
  }


  // The first component to write something that is not a number, in the order
  // the plan ran them -- so it names the source rather than the first thing
  // downstream of it to go bad.  Only ever called once the output stage has
  // found one (see AudioProcessor.onBadAudio), so walking every sample of every
  // port costs nothing that matters; the buffers still hold the block it was
  // found in.
  //
  // A component's INPUTS come first, because a port can be poisoned on the way
  // in -- a transfer whose modulation has no depth to apply resolves to NaN for
  // every sample, and the buffer the consumer then reads is the first place it
  // is visible.  Naming the consumer's output instead sends you reading DSP
  // that did exactly what it was told.  Anything upstream that went bad on its
  // own is still named first: it ran first, so it is reached first.
  findBad() {
    for (const comp of this.order ?? []) {
      const voices = comp.pool?.voices ?? this.voices

      // Not a disabled component's: the plan writes its outputs instead and
      // never transfers into these, so they hold whatever they last held.
      if (!comp.disabled)
        for (const port in comp.inputs)
          if (this._isBadBuffer(comp.config.inputs[port], comp.inputs[port],
              voices, _BLOCK_))
            return {id: comp.id, port, input: true, buf: comp.inputs[port]}

      for (const [port, cfg] of Object.entries(comp.config.outputs))
        if (this._isBadBuffer(cfg, comp.outputs[port], voices, _BLOCK_))
          return {id: comp.id, port, buf: comp.outputs[port]}
    }

    return null
  }


  // What the DSP actually used, for a port the UI is watching: [current voice,
  // ...one value per voice], NaN where a voice is not sounding.  Per voice and
  // self-describing, so a view can draw every voice and say which one is the
  // newest -- the same deal the Scope's payload offers (see liveInputs).
  //
  // The buffer is held on the config, so publishing allocates nothing per
  // block, and `_actual` is the byte view of it because that is what ctx.update
  // sends as a block.  A voice keeps its previous value between the header and
  // the fill below, which is what lets the signal case smooth per voice.
  _pub(cfg) {
    const n = this.voices.length
    let buf = cfg._pubBuf

    if (!buf || buf.length != n + 1) {
      buf = cfg._pubBuf = new Float32Array(n + 1).fill(NaN)
      cfg._actual = new Uint8Array(buf.buffer)
    }

    buf[0] = this.current
    return buf
  }


  // A port whose base is a signal and which nothing else is wired to: the base
  // is the whole of where it sits, because there is no modulation departing
  // from it.
  //
  // Still mapped through the curve, not copied: a base is a POSITION along the
  // port's travel and the buffer holds the port's VALUE (see _fold).
  //
  // Through the curve DIRECTLY and not the port's scaler, because the scaler
  // answers what a wire does and there is no wire here.  A raw port's scaler
  // ignores its base by definition -- rightly, since raw means the wire IS the
  // value -- and that left a based port sitting at zero.
  _copy(buf, base, cfg) {
    const c  = curve(cfg)
    const at = p => valueAt(c, p < 0 ? 0 : (1 < p ? 1 : p))

    const still = base.constant === true
    buf.constant = still

    typeOf(cfg).copy(this, buf, base, at, still)

    if (cfg._subscribed) {
      const pub = this._pub(cfg)
      for (let vo = 0; vo < this.voices.length; vo++)
        pub[vo + 1] = this.voices[vo].active
          ? at((base[vo] ?? base[0])[0]) : NaN
    }
  }


  // One value into every voice -- so the port is constant by construction,
  // which covers both an unwired input and a disabled component's outputs.
  // A knob ramping to a new value is the exception: it is a moving base.
  _fill(buf, cfg) {
    const ramp = this._ramp(cfg)
    if (ramp) return this._copy(buf, ramp, cfg)

    const val = portVal(cfg)

    buf.constant = true
    typeOf(cfg).fill(this, buf, val, cfg)

    if (cfg._subscribed) {
      const pub = this._pub(cfg)
      for (let vo = 0; vo < this.voices.length; vo++)
        pub[vo + 1] = this.voices[vo].active ? val : NaN
    }
  }


  // A knob's ramp to a new value this block, or null (see portRamp)
  _ramp(cfg) {return cfg._ramp ? rampBase(cfg, this.blk, this.rate) : null}


  // Which source voice feeds this one, or -1 when none does: either past the
  // source's width (voiceMap's ABSENT) or a voice the source is not running
  // this block.  Two sets do not go idle together, and an idle voice's
  // buffer still holds what it held last -- reading it would sum in a note that
  // has already stopped.
  _srcVoice(vo, map, srcVoices) {
    if (!map) return vo
    const sv = map[vo]
    return sv < 0 || !srcVoices[sv].active ? -1 : sv
  }


  // What one component contributes to the reverse pass: a carry per voice, and
  // for each voiced input the source it hands that carry back to.
  _backStep(comp, ctx) {
    const pool  = comp.pool || ctx.mono
    const width = pool.voices.length
    const meas  = new Set(comp.measure ?? [])
    const edges = []

    // A component that does no DSP folds nothing together, so it must not be
    // read as folding here either.  The domain analysis already exempts a
    // disabled one (see VoiceDomains, `shapes`), which leaves its pool as wide
    // as its input's -- and reading the config alone then claimed every voice
    // of that wide pool was one collapsed group.
    const collapses = comp.config.collapse && !comp.disabled

    // The wire into each port, not the knobs layered over it: a layer carries a
    // position rather than audio, so there is nothing of the output in it to
    // walk back through (see _fold).
    for (const port of comp.sources.keys()) {
      const src     = comp.sourceAt(port)
      const cfg     = comp.config.inputs[port]
      const srcComp = src && this.components.get(src.con.srcID)
      const type    = cfg && portType(cfg)
      if (!src || !cfg || type == 'enum' || !srcComp) continue

      edges.push({port, srcId: src.con.srcID, carry: null,
        // The PORT's pool, as everywhere a source's width is read (see _step)
        map: voiceMap(srcComp.poolFor(src.con.srcPort), pool,
          summed(comp.config, type, collapses)),
        rms: meas.has(port) ? new Float32Array(width) : null})
    }

    // A collapse sums a GROUP of voices into one, so a carry that came back for
    // that one belongs to every voice in the group.  `all` sums the lot; `stack`
    // sums each stack group onto the level above.
    const spread = collapses
      ? (comp.config.inputs.mode?.value == 'stack' ? pool.stack : width) : 0

    return {ins: comp.inputs, voices: pool.voices, edges, spread,
      carry:  new Float32Array(width),
      hold:   !!comp.config.hold,
      source: pool.source === comp ? pool : null}
  }


  // Per-voice RMS at one measurement point.  A voice that is not running has no
  // constraint to offer, which is what Infinity means here.
  _rms(buf, voices, out) {
    for (let vo = 0; vo < voices.length; vo++) {
      out[vo] = Infinity
      if (!voices[vo].active) continue

      let sum = 0
      for (let ch = 0; ch < _CHS_; ch++) {
        const b = buf[vo][ch]
        for (let i = 0; i < _BLOCK_; i++) sum += b[i] * b[i] * 0.707
      }

      out[vo] = fastSqrt(sum / _BLOCK_)
    }
  }


  // How much of each voice actually reaches the output.
  //
  // Walking back from whatever sends audio out of the engine, a voice's level
  // can only be bounded further: a quieter point downstream means less of it got
  // through, and a LOUDER one means the extra came from something else in the
  // mix, so it vouches for nothing.  Either way the smaller number is the
  // honest one -- so it is the minimum along a path, and the maximum across
  // paths where a voice reaches the output by more than one.
  //
  // One pass covers every voice: the carry is an array, and the per-voice part
  // is the inner loop.  Reading a port's level is the cost, which is why the
  // caller skips the pass unless something is tailing off (AudioGraph.process).
  //
  // -Infinity means no path to the output at all, which is not the same as
  // silence: a chain that only reaches a Meter is unmeasured, not killed.
  measure(ctx) {
    const back = this.back
    if (!back) return

    for (let i = 0; i < back.length; i++)
      back[i].carry.fill(back[i].hold ? Infinity : -Infinity)

    for (let i = back.length - 1; 0 <= i; i--) {
      const b      = back[i]
      const voices = b.voices

      // What came back for the summed voice is what every voice of that group is
      // worth.  The forward map cannot say so -- it is many-to-one the other way
      // round, and reading it as written left every voice but the first looking
      // unmeasured past a Voice Sum.
      if (1 < b.spread)
        for (let vo = 0; vo < voices.length; vo++) {
          const head = ((vo / b.spread) | 0) * b.spread
          if (b.carry[vo] < b.carry[head]) b.carry[vo] = b.carry[head]
        }

      for (let e = 0; e < b.edges.length; e++) {
        const edge = b.edges[e]
        if (!edge.carry) continue

        if (edge.rms) this._rms(b.ins[edge.port], voices, edge.rms)

        for (let vo = 0; vo < voices.length; vo++) {
          if (!voices[vo].active) continue

          const sv = edge.map ? edge.map[vo] : vo
          if (sv < 0) continue

          let val = b.carry[vo]
          if (edge.rms && edge.rms[vo] < val) val = edge.rms[vo]
          if (edge.carry[sv] < val) edge.carry[sv] = val
        }
      }
    }

    // What reached a note source is what its voices are worth.  The carry the
    // source itself ends up with is indexed by its own pool's voices, and the
    // path back to it runs through the signal ports its notes leave by.
    for (let i = 0; i < back.length; i++) {
      const b = back[i]
      if (!b.source) continue

      const voices = b.source.voices
      const n      = Math.min(voices.length, b.carry.length)

      for (let vo = 0; vo < n; vo++) {
        const c = b.carry[vo]
        voices[vo].measured = c === -Infinity ? 0 : (c < LIVE_RMS ? -1 : 1)
      }
    }
  }


  // How a port scales depends only on its config, which moves when the user
  // edits something -- not per sample, which is how often it used to be
  // decided.  Pick the shape once and hand back closures with the range and
  // curve bound in, so a block costs one lookup instead of a branch chain per
  // sample.  The key is exactly the fields they bind -- `value`, `mod` and the
  // mode move as the user works, and while a port's range, curve and rest are
  // fixed today, keying on them costs nothing and cannot go stale if that
  // changes.
  //
  // Two forms: `one` maps a single value, `block` a whole buffer.  Built
  // together so they cannot fall out of step.
  // `block` and not merely the cache object: these are FUNCTIONS on a config,
  // and a config that has been through JSON comes back carrying `_scaleFns: {}`
  // -- the key survives, everything in it does not.  The travel keys all match,
  // so the check below passed and handed back an empty scaler: a port with no
  // mapping at all, which reaches the DSP as `block is not a function`.
  _scaler(cfg) {
    if (cfg._scaleFns?.block && cfg._sMod === cfg.mod && cfg._sVal === cfg.value &&
      cfg._sMin === cfg.min && cfg._sMax === cfg.max &&
      cfg._sScale === cfg.scale && cfg._sMode === cfg.modMode &&
      cfg._sRest === cfg.rest)
      return cfg._scaleFns

    cfg._sMod   = cfg.mod
    cfg._sVal   = cfg.value
    cfg._sMin   = cfg.min
    cfg._sMax   = cfg.max
    cfg._sScale = cfg.scale
    cfg._sMode  = cfg.modMode
    cfg._sRest  = cfg.rest

    return cfg._scaleFns = {
      one:    this._buildScaler(cfg),
      block:  this._buildBlockScaler(cfg),
      // The same two with the base handed in rather than baked in, for a port
      // whose knob position is itself a signal (see _fold).  Built
      // together with the others so they cannot fall out of step.
      oneAt:  this._buildScalerAt(cfg),
      atBase: this._buildBaseScaler(cfg),
    }
  }


  // The same as `_buildScaler`, with the base as an argument.  Both scalers
  // already take it per call -- `lin.scale(x, base, depth, ...)` -- so this is
  // the same call with a different second argument, not another curve.
  //
  // The base arrives as a POSITION, 0..1 along the port's travel, which is what
  // `_span` computes and what the scalers expect there (see _fold).
  //
  // Where the knob position lands is the MODE's business, and `_span` is what
  // says so: offset departs from the knob and reaches `mod` of the travel, and
  // scale departs from where the port RESTS and reaches the knob itself.  So a
  // moving knob moves the base in one mode and the depth in the other -- taking
  // it for the base in both left a scale-mode port sitting at the knob instead
  // of falling back to rest, which is a bowed string that never stops.
  _buildScalerAt(cfg) {
    if (modeOf(cfg) == 'raw') return this._buildScaler(cfg)

    if (!(cfg.min < cfg.max)) {
      const v = isFinite(cfg.min) ? cfg.min : 0
      return () => v
    }

    const c     = curve(cfg)
    const scale = modeOf(cfg) == 'scale'
    const from  = scale ? posOf(c, finite(rest(cfg))) : 0
    const mod   = cfg.mod || 0
    const min   = c.min
    const max   = c.max

    if (c.geo) {
      const log = this.log
      const off = c.off
      const oct = c.oct

      return (x, b) => log.scale(x < -1 ? -1 : (1 < x ? 1 : x),
        scale ? from : b, scale ? b - from : mod, min, max, oct) - off
    }

    const lin = this.lin

    return (x, b) => lin.scale(x < -1 ? -1 : (1 < x ? 1 : x),
      scale ? from : b, scale ? b - from : mod, min, max)
  }


  // ...and over a block, reading the base per sample.  `s` may be null: a port
  // with a moving base and nothing wired to it still has to be written every
  // sample, because the base is what is moving.
  _buildBaseScaler(cfg) {
    const at = this._buildScalerAt(cfg)

    if (modeOf(cfg) == 'raw')
      return (d, b, s) => {
        for (let i = 0; i < _BLOCK_; i++) d[i] = at(s ? s[i] : b[i])
      }

    return (d, b, s) => {
      for (let i = 0; i < _BLOCK_; i++) d[i] = at(s ? s[i] : 0, b[i])
    }
  }


  // The curve a port maps its modulation over.  These have to agree with
  // portScale.js, which maps the same curves for the controls -- a control and
  // the DSP disagreeing means the knob lies about what you will hear.
  _buildScaler(cfg) {
    // Raw: the wire passes through, clamped to whatever range exists
    if (modeOf(cfg) == 'raw') {
      const lo = cfg.min
      const hi = cfg.max

      if (lo == undefined && hi == undefined) return x => x
      if (lo == undefined) return x => hi < x ? hi : x
      if (hi == undefined) return x => x < lo ? lo : x
      return x => x < lo ? lo : (hi < x ? hi : x)
    }

    // A degenerate range leaves exactly one value, whatever the modulation
    // says.  Checked before any curve because every one of them divides by the
    // span: NaN here would poison the whole graph downstream, and with
    // ctx.debug off nothing would trip on it.
    if (!(cfg.min < cfg.max)) {
      const v = isFinite(cfg.min) ? cfg.min : 0
      return x => v
    }

    if (!isLinear(cfg.scale) && cfg.scale != 'log' && cfg.scale != 'ratio')
      warnScale(cfg.scale)

    const {base, depth, c} = this._span(cfg)
    const min = c.min
    const max = c.max

    if (c.geo) {
      const log = this.log
      const off = c.off
      const oct = c.oct

      return x =>
        log.scale(x < -1 ? -1 : (1 < x ? 1 : x), base, depth, min, max, oct) -
          off
    }

    const lin = this.lin

    return x => lin.scale(x < -1 ? -1 : (1 < x ? 1 : x), base, depth, min, max)
  }


  // What the signal moves, and from where, for the two modes that involve the
  // control.  Offset departs from where the control is set and reaches `mod` of
  // the travel; scale departs from where the port rests and reaches the control
  // itself, so the setting becomes what a full-scale signal is worth and the
  // curve carries -- a geometric port sweeps geometrically.
  //
  // The curve comes from portCurve, the same place the control gets it, so a
  // knob cannot promise one mapping while this applies another.  Neither
  // position is clamped: the scalers clamp `base + signal * depth` themselves,
  // so a value outside its range can still be modulated back into it.
  _span(cfg) {
    const c     = curve(cfg)
    const pos   = posOf(c, portVal(cfg))
    const scale = modeOf(cfg) == 'scale'
    const base  = scale ? posOf(c, rest(cfg)) : pos
    const depth = scale ? pos - base : cfg.mod || 0

    // Neither may be anything but a number: they multiply every sample of the
    // block, so one NaN here is a NaN in the bus and every accumulator past it
    // (see test/nan.js).  A port in `offset` with no depth set is the one that
    // reaches this -- and it is not a mystery to guess at, it is a port the
    // signal does not move, which is exactly what the control already draws
    // for it (see ui/BaseCtrl.modDepth).
    return {c, base: finite(base), depth: finite(depth)}
  }


  // The same curve as `_buildScaler`, over a whole buffer with the arithmetic
  // inline instead of a call per sample.  A modulated signal port is _BLOCK_
  // calls per voice per block, and that call was most of what the port cost:
  // 1.12x on a poly patch, bit-identical.
  //
  // The arithmetic is duplicated here deliberately -- inlining it IS the
  // optimization.  Nothing above it is: both forms read the same `curve()`,
  // `_scaler` builds them together, and test/curve.js holds them to each other
  // over every port config in the codebase.  That is what stops them drifting
  // the way portScale and the DSP once did.
  _buildBlockScaler(cfg) {
    // Raw: the wire passes through, clamped to whatever range exists
    if (modeOf(cfg) == 'raw') {
      const lo = cfg.min
      const hi = cfg.max

      if (lo == undefined && hi == undefined) return (d, s) => d.set(s)

      if (lo == undefined) return (d, s) => {
        for (let i = 0; i < _BLOCK_; i++) {const x = s[i]; d[i] = hi < x ? hi : x}
      }

      if (hi == undefined) return (d, s) => {
        for (let i = 0; i < _BLOCK_; i++) {const x = s[i]; d[i] = x < lo ? lo : x}
      }

      return (d, s) => {
        for (let i = 0; i < _BLOCK_; i++) {
          const x = s[i]
          d[i] = x < lo ? lo : (hi < x ? hi : x)
        }
      }
    }

    if (!(cfg.min < cfg.max)) {
      const v = isFinite(cfg.min) ? cfg.min : 0
      return d => d.fill(v)
    }

    const {base, depth, c} = this._span(cfg)
    const min = c.min

    // LogScaler.scale, unrolled: the table is one octave, so the position's
    // whole octaves are a shift and its fraction is the interpolated lookup.
    if (c.geo) {
      const off = c.off
      const oct = c.oct
      const tbl = this.log.log2Table
      const n   = this.log.tableSize

      return (d, s) => {
        for (let i = 0; i < _BLOCK_; i++) {
          let x = s[i]
          if (x < -1) x = -1; else if (1 < x) x = 1

          let p = base + x * depth
          if (p < 0) p = 0; else if (1 < p) p = 1

          const t  = p * oct
          const o  = t | 0
          const tp = (t - o) * n
          const ix = tp | 0
          const y0 = tbl[ix]

          d[i] = min * (y0 + (tp - ix) * (tbl[ix + 1] - y0)) * (1 << o) - off
        }
      }
    }

    const span = c.max - min

    return (d, s) => {
      for (let i = 0; i < _BLOCK_; i++) {
        let x = s[i]
        if (x < -1) x = -1; else if (1 < x) x = 1

        let p = base + x * depth
        if (p < 0) p = 0; else if (1 < p) p = 1

        d[i] = min + p * span
      }
    }
  }


}
