// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import FFT           from './FFT.js'
import {instantiate} from './pffft.js'

// Convolution against an impulse response, partitioned NON-UNIFORMLY: short
// partitions at the front, where the answer is due immediately, doubling as
// they go back into the tail, where there is slack to compute them in.
//
// Uniform partitioning at the block size costs O(L/B) per sample.  Every block
// touches the whole impulse and the whole input history, so a 4s tail is 1500
// partitions read 375 times a second -- and measured, the cost per BLOCK barely
// moves with the partition size, because the bins touched are the same either
// way.  What changes is how much audio the block covers.  Doubling makes it
// O(log L): the same impulse is 55 partitions and about a tenth of the cost,
// with the same zero latency.
//
// The scheme is Gardner's -- two partitions of each size, then double:
//
//   stage   size   covers        runs
//     0      128   0..256        every block
//     1      256   256..768      every 2 blocks
//     2      512   768..1792     every 4
//     3     1024   1792..3840    every 8
//     4     2048   3840..7936    every 16
//     5     4096   7936..end     every 32
//
// A stage may not start before its own partition length has elapsed, or its
// output would be due before the input it needs had arrived.  Two partitions of
// P/2 cover exactly P, so `A >= P` holds for every stage after the first BY
// CONSTRUCTION -- and the first has A = 0 and answers inside its own block,
// which is what makes the whole thing zero latency.
//
// So every stage but the first writes into the FUTURE, and the output is an
// accumulator ring rather than a buffer: each stage drops its P samples where
// they land, and the block being played reads whatever has been laid down for
// it by then.
//
// The arithmetic is pffft's.  Its zconvolve_accumulate IS the inner loop -- one
// SIMD multiply-accumulate over a partition's spectrum -- so a partition costs
// a call and no JavaScript arithmetic at all.
//
// One convolver is one channel; a stereo effect makes two.

const MAXP = 4096   // Largest partition.  Past this the transform costs more
                    // than the accumulate saves, and the ring only deepens.

const QUIET = 1e-12 // What counts as no input at all; see process()


const nextPow2 = n => {let p = 1; while (p < n) p *= 2; return p}


// Where each stage starts and how much it covers.  Fixed by the block size
// alone: only how many partitions the LAST occupied stage holds depends on the
// impulse, which is what lets one impulse replace another without replanning.
// `phase` is when in its cycle a stage takes its turn, and it is what keeps the
// worst block near the average.  Left at 0 the periods are 1, 2, 4 ... blocks,
// so every stage fires together on every block divisible by the longest -- one
// block in 32 doing the work of all six.  Measured, that block ran 100x the
// median and took a third of the deadline on its own.
//
// Half a period apart puts each on a distinct residue: stage 1 on odd blocks,
// stage 2 on 2 mod 4, stage 3 on 4 mod 8 ... each with a different lowest set
// bit, so no two of one convolver's stages ever coincide.  `seat` turns the
// whole pattern again for the next channel, whose deepest stage would otherwise
// land on the same block as this one's and double the peak.
//
// Any phase is CORRECT -- a stage's output lands `A` ahead of it, and `A >= P`
// gives it a full period of slack whenever within the period it runs -- so all
// of this is free.
function planStages(hop, seat) {
  const stages = []

  for (let P = hop, A = 0;;) {
    const steps = P / hop         // Blocks in this stage's period
    const turn  = Math.floor(steps / 2 + seat * steps / 4) % steps

    // The first stage has to answer inside its own block, so it alone runs on
    // the beat.  It is also the cheapest, so there is nothing to spread.
    const phase = A ? turn * hop : 0

    if (MAXP <= P) {stages.push({P, A, phase, cap: Infinity}); break}

    stages.push({P, A, phase, cap: 2 * P})
    A += 2 * P
    P *= 2
  }

  return stages
}


export default class Convolver {
  // `seat` spreads one convolver's stage runs against another's; pass each
  // channel of a stereo effect a different one
  constructor(hop, seat = 0) {
    this.hop  = hop
    this.len  = 0        // Impulse length, in samples
    this.at   = 0        // Input consumed, in samples
    this.gap  = 0        // ...how much of the tail of it was silence
    this.idle = false    // ...enough of it that nothing can be sounding
    this.live = false    // An impulse has been installed at all
    this.clean = true    // Nothing has been fed in since the last reset

    this.stages = planStages(hop, seat)

    // The input every stage reads its frame out of, and the output they all
    // accumulate into.  The ring has to reach from the block being played to
    // the furthest a stage writes, which is the last stage's own offset.
    const last = this.stages[this.stages.length - 1]

    this.xin  = new Float32Array(nextPow2(2 * MAXP))
    this.ring = new Float32Array(nextPow2(last.A + hop))
    this.xmask = this.xin.length - 1
    this.ymask = this.ring.length - 1

    this._createWASM()

    for (const st of this.stages) {
      st.setup = this._exports.k(2 * st.P, 0)   // pffft_new_setup(2P, REAL)
      st.spec  = [{ptr: 0, parts: 0, cap: 0}, {ptr: 0, parts: 0, cap: 0}]
      st.fdl   = 0
      st.frames = 0      // ...how many it holds
      st.slot  = -1
      st.held  = 0
      st.cur   = 0
      st.pending = false
    }
  }


  // `heap` is re-made on every growth, since a longer impulse allocates: see
  // pffft.js, and _grow below for what depends on it
  _createWASM() {
    const wasm = instantiate(FFT.module,
      buf => this.heap = new Float32Array(buf))

    this._exports = wasm.exports
    this.heap     = new Float32Array(wasm.memory.buffer)

    // Shared by every stage, since they run one at a time.  `o` is
    // pffft_transform, whose output is in the internal SIMD order
    // zconvolve_accumulate (`n`) expects -- not the ordered form FFT.js uses,
    // which would cost a reorder each way.
    this._scr  = this._alloc(2 * MAXP)
    this._work = this._alloc(2 * MAXP)
    this._acc  = this._alloc(2 * MAXP)
    this._out  = this._alloc(2 * MAXP)
    this._alt  = this._alloc(2 * MAXP)   // The outgoing impulse, while it fades
  }


  _alloc(floats) {return this._exports.f(floats * 4)}


  destroy() {
    for (const st of this.stages) {
      for (const s of st.spec) if (s.ptr) this._exports.h(s.ptr)
      if (st.fdl)   this._exports.h(st.fdl)
      if (st.setup) this._exports.l(st.setup)
    }

    for (const p of [this._scr, this._work, this._acc, this._out, this._alt])
      if (p) this._exports.h(p)
  }


  // A change is still working its way out through the stages.  The caller waits
  // for this before asking for another: a stage carries one impulse and one
  // replacement, and a third would have nowhere to go.
  get busy() {return this.stages.some(st => st.pending)}


  // How long that takes, in blocks: the deepest stage runs once in this many,
  // and nothing is settled until it has.  What a caller counts out where there
  // is no convolver running to ask (see ConvolutionReverb._reshape).
  get span() {return this.stages[this.stages.length - 1].P / this.hop}


  // Install an impulse.  Each stage takes the slice of it that falls in its own
  // range and changes over at its next run -- see _runStage for the join.
  setIR(ir) {
    const n = 2 * MAXP

    for (const st of this.stages) {
      const end   = Math.min(ir.length, st.A + st.cap)
      const parts = Math.max(0, Math.ceil((end - st.A) / st.P))
      const next  = st.spec[st.cur ^ 1]
      const size  = 2 * st.P

      if (next.cap < parts) {
        if (next.ptr) this._exports.h(next.ptr)
        next.ptr = this._alloc(parts * size)
        next.cap = parts
      }

      next.parts = parts

      // The upper half of every partition is zero, and so is the tail of the
      // last one.  That is the overlap-save condition rather than padding for
      // its own sake: it is what makes the circular product agree with the
      // linear one.
      for (let p = 0; p < parts; p++) {
        const at  = this._scr >> 2
        const off = st.A + p * st.P
        const len = Math.min(st.P, ir.length - off)

        this.heap.fill(0, at, at + size)
        for (let i = 0; i < len; i++) this.heap[at + i] = ir[off + i]

        this._exports.o(st.setup, this._scr, next.ptr + p * size * 4,
          this._work, 0)
      }

      this._grow(st, Math.max(parts, st.spec[st.cur].parts))

      // Nothing to change over from on the first one -- nor on a stage with no
      // delay line, which the impulse does not reach and process() never runs,
      // so a ramp it is waiting for would never come (see _settle)
      if (this.live && st.frames) st.pending = true
      else st.cur = st.cur ^ 1
    }

    this.len  = ir.length
    this.live = true
  }


  // A stage's delay line holds one transformed frame per partition.  Growing it
  // KEEPS the history: a frame is addressed by its age, so each is copied to
  // where that age lands in the larger ring.  Dropping it would leave a ringing
  // tail convolving against silence -- the artifact the changeover exists to
  // avoid.
  //
  // Ages the old ring never held stay zero, and correctly so: that history was
  // overwritten while the shorter impulse played and is genuinely gone, so a
  // longer tail fills in over its own length.
  _grow(st, frames) {
    if (frames <= st.frames) return

    const size = 2 * st.P
    const ptr  = this._alloc(frames * size)
    const heap = this.heap
    const to   = ptr >> 2
    const from = st.fdl >> 2

    heap.fill(0, to, to + frames * size)

    for (let age = 0; age < st.held; age++) {
      const src = from + ((st.slot - age + st.frames) % st.frames) * size
      heap.copyWithin(to + ((st.slot - age + frames) % frames) * size,
        src, src + size)
    }

    if (st.fdl) this._exports.h(st.fdl)

    st.fdl    = ptr
    st.frames = frames
  }


  // A pending changeover taken at once, with no ramp.  Called where there is no
  // tail to ramp against -- a reset, and the idle state, which IS the zero
  // state -- because only a stage RUN clears `pending`, and a convolver that is
  // not running would otherwise hold `busy` true for good.  The caller waits on
  // that, so the impulse and every control that shapes it stop moving (see
  // audio/ConvolutionReverb._reshape).
  _settle() {
    for (const st of this.stages)
      if (st.pending) {st.pending = false; st.cur ^= 1}
  }


  // `gap` survives: it is how long the INPUT has been silent, which is a fact
  // about the stream and not about the state being cleared here.  Zeroing it
  // would drop straight back out of the idle state on the next silent block and
  // rebuild everything, once per block, for as long as the silence lasted.
  // Free to call on a convolver that is already cleared, and it is called that
  // way: a voice with no note on it is reset on EVERY block (see
  // ConvolutionReverb.process), while the fills below are the whole delay line
  // -- O(impulse) per channel per block, which on a wide instance was most of
  // what the component cost with nothing playing at all.
  reset() {
    this._settle()
    if (this.clean) return
    this.clean = true

    this.xin.fill(0)
    this.ring.fill(0)
    this.at = 0

    for (const st of this.stages) {
      st.slot = -1
      st.held = 0
      if (st.fdl)
        this.heap.fill(0, st.fdl >> 2, (st.fdl >> 2) + st.frames * 2 * st.P)
    }
  }


  // One partition set against the frame already in the delay line, inverse
  // transformed into `dest`.  The second half of the product is the only part
  // free of the circular wrap, which is the P samples this run is responsible
  // for.
  _mix(st, spec, dest) {
    const size = 2 * st.P

    this.heap.fill(0, this._acc >> 2, (this._acc >> 2) + size)

    for (let p = 0; p < spec.parts; p++) {
      const age = (st.slot - p + st.frames) % st.frames
      this._exports.n(st.setup, st.fdl + age * size * 4,
        spec.ptr + p * size * 4, this._acc, 1 / size)
    }

    this._exports.o(st.setup, this._acc, dest, this._work, 1)
  }


  // One stage's turn.  Its frame is the last 2P samples of input; what it
  // produces lands `A` samples further on than it would if this were the only
  // stage there was.
  _runStage(st) {
    const P    = st.P
    const size = 2 * P
    const at   = this._scr >> 2

    for (let i = 0; i < size; i++)
      this.heap[at + i] = this.xin[(this.at - size + i) & this.xmask]

    st.slot = (st.slot + 1) % st.frames
    if (st.held < st.frames) st.held++

    this._exports.o(st.setup, this._scr, st.fdl + st.slot * size * 4,
      this._work, 0)

    // A stage's runs TILE the output -- each lays down exactly the P samples
    // where the last one stopped -- so a run boundary is the only seam an
    // impulse change has, and the run that straddles it is the only place
    // needing a ramp.  Ramped across its own P samples: 2.7ms at the front,
    // where a change has to be quick, and 85ms out in the tail, where a step
    // would be heard and a slow ramp cannot be.
    //
    // Which also means a change reaches the early reflections at once and the
    // late tail a few tens of milliseconds behind, in the order a room would.
    const ramp = st.pending

    this._mix(st, st.spec[st.cur], this._out)

    if (ramp) {
      this._mix(st, st.spec[st.cur ^ 1], this._alt)
      st.pending = false
      st.cur ^= 1
    }

    const y    = (this._out >> 2) + P
    const z    = (this._alt >> 2) + P
    const base = this.at - P + st.A

    if (!ramp)
      for (let i = 0; i < P; i++)
        this.ring[(base + i) & this.ymask] += this.heap[y + i]

    else
      for (let i = 0; i < P; i++) {
        const was = this.heap[y + i]
        this.ring[(base + i) & this.ymask] +=
          was + (this.heap[z + i] - was) * (i / P)
      }
  }


  process(input, output) {
    const hop = this.hop

    // Silence, in samples, at the tail of what has been fed in.  Once that
    // reaches the impulse plus the deepest frame any stage reads, two things
    // are true at once: every term of this block's output is zero, and every
    // stage run since then wrote zeros into the ring.  So the state IS the zero
    // state, and dropping into it cannot cut a tail -- by then there is
    // provably no tail left to cut.
    //
    // Against a floor rather than against zero: a delay line upstream writes a
    // denormal guard into what it holds (see FracDelay.write), so a silent
    // pre-delayed send reads as 1e-18 and never as 0.  A unit-energy impulse
    // has `sum|h| <= sqrt(len)`, so what this lets through is under -180dB.
    let quiet = true
    for (let i = 0; i < hop; i++)
      if (QUIET < Math.abs(input[i])) {quiet = false; break}

    this.gap = quiet ? this.gap + hop : 0

    // ...and never while a change is still pending, silent or not: only a stage
    // RUN clears one, so skipping the work here would leave it pending for
    // good.  Thirty-two blocks of silence through the stages is what it costs
    // to have `busy` mean the same thing whether or not anything is sounding.
    if (this.live && !this.busy && this.len + 2 * MAXP <= this.gap) {
      if (!this.idle) {
        this.reset()
        this.idle = true
      }

      return output.fill(0)
    }

    this.idle  = false
    this.clean = false

    for (let i = 0; i < hop; i++)
      this.xin[(this.at + i) & this.xmask] = input[i]

    this.at += hop

    if (!this.live) return output.fill(0)

    for (const st of this.stages)
      if (st.frames && this.at % st.P == st.phase) this._runStage(st)

    // Read what has been laid down for this block, and leave the ring clean
    // behind it: a slot is written by whatever stage reaches it and never
    // cleared by one, so the reader is what empties it.
    const base = this.at - hop

    for (let i = 0; i < hop; i++) {
      const at = (base + i) & this.ymask
      output[i]     = this.ring[at]
      this.ring[at] = 0
    }
  }
}
