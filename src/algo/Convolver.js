import FFT           from './FFT.js'
import {instantiate} from './pffft.js'

// Convolution against an impulse response, partitioned into blocks of one
// engine block each.  Nothing is delayed: the first partition covers the very
// samples the block is producing, so this can sit in a dry path without
// anything downstream being pushed late.
//
// The arithmetic is pffft's.  Its zconvolve_accumulate IS the inner loop -- one
// SIMD multiply-accumulate over a partition's spectrum -- so a long tail costs
// a call per partition and no JavaScript arithmetic at all.  A four second
// stereo impulse measures ~6% of a core at 48k, which is what makes uniform
// partitions affordable: the usual non-uniform scheme buys latency this does
// not have to pay.
//
// One convolver is one channel; a stereo effect makes two.  What IS shared,
// between the impulse fading out and the one fading in, is the delay line of
// transformed INPUT, which does not depend on the impulse at all.  So a
// crossfade costs a second spectrum and a second accumulate -- not a second
// convolver, and not a second forward transform.

export default class Convolver {
  constructor(hop) {
    this.hop   = hop
    this.n     = hop * 2      // Overlap-save: half history, half new input
    this.fdl   = 0            // Transformed input, one frame per partition
    this.parts = 0            // ...how many it holds
    this.slot  = -1           // ...where this block's frame goes
    this.held  = 0            // ...how many of them are real yet
    this.cur   = 0            // Which impulse is playing
    this.fade  = 0            // Blocks of crossfade left
    this.span  = 0            // ...of how many
    this.ir    = [{ptr: 0, parts: 0, cap: 0}, {ptr: 0, parts: 0, cap: 0}]

    this._createWASM()

    this.prev = new Float32Array(hop)
    this.mix  = new Float32Array(hop)
  }


  // `heap` is re-made on every growth, since an impulse longer than the last
  // one allocates: see pffft.js, and _grow below for what depends on it
  _createWASM() {
    const wasm = instantiate(FFT.module,
      buf => this.heap = new Float32Array(buf))

    this._exports = wasm.exports
    this.heap     = new Float32Array(wasm.memory.buffer)

    // pffft_new_setup(n, PFFFT_REAL=0).  `o` is pffft_transform, whose output
    // is in the internal SIMD order zconvolve_accumulate (`n`) expects -- not
    // the ordered form FFT.js uses, which would cost a reorder each way.
    this._setup = this._exports.k(this.n, 0)
    this._scr   = this._alloc(this.n)
    this._work  = this._alloc(this.n)
    this._acc   = this._alloc(this.n)
    this._out   = this._alloc(this.n)
  }


  _alloc(floats) {return this._exports.f(floats * 4)}


  destroy() {
    for (const ir of this.ir) if (ir.ptr) this._exports.h(ir.ptr)
    for (const p of [this.fdl, this._scr, this._work, this._acc, this._out])
      if (p) this._exports.h(p)
    if (this._setup) this._exports.l(this._setup)
  }


  get busy() {return 0 < this.fade}


  // Install an impulse, crossfading from the one playing over `blocks`.  There
  // is nothing to fade from on the first one, so it simply starts.
  //
  // The caller is expected not to do this while `busy` -- see the coalescing
  // rule in ConvolutionReverb -- because a fade cannot be redirected part way
  // without a step.  One that does it anyway lands the fade it interrupted.
  setIR(ir, blocks = 0) {
    if (this.fade) this._settle()

    const next  = this.ir[this.cur ^ 1]
    const parts = Math.max(1, Math.ceil(ir.length / this.hop))

    if (next.cap < parts) {
      if (next.ptr) this._exports.h(next.ptr)
      next.ptr = this._alloc(parts * this.n)
      next.cap = parts
    }

    next.parts = parts

    // The upper half of every partition is zero, and so is the tail of the last
    // one.  That is the overlap-save condition rather than padding for its own
    // sake: it is what makes the circular product agree with the linear one.
    for (let p = 0; p < parts; p++) {
      const at  = this._scr >> 2
      const len = Math.min(this.hop, ir.length - p * this.hop)

      this.heap.fill(0, at, at + this.n)
      for (let i = 0; i < len; i++) this.heap[at + i] = ir[p * this.hop + i]

      this._exports.o(this._setup, this._scr, next.ptr + p * this.n * 4,
        this._work, 0)
    }

    this._grow(Math.max(parts, this.ir[this.cur].parts))

    if (blocks && this.ir[this.cur].parts) this.fade = this.span = blocks
    else this._settle()
  }


  _settle() {
    this.cur ^= 1
    this.fade = 0
  }


  // The delay line holds one frame per partition of the longest impulse in
  // play.  Growing it KEEPS the history: a frame is addressed by its age, so
  // each one is copied to where that age lands in the larger ring.  Dropping it
  // instead would leave a ringing tail convolving against silence -- the very
  // artifact the crossfade is there to avoid.
  //
  // Ages the old ring never held stay zero, and correctly so: that history was
  // overwritten while the shorter impulse was playing and is genuinely gone, so
  // a longer tail fills in over its own length.
  _grow(parts) {
    if (parts <= this.parts) return

    const ptr  = this._alloc(parts * this.n)
    const heap = this.heap
    const to   = ptr >> 2
    const from = this.fdl >> 2

    heap.fill(0, to, to + parts * this.n)

    for (let age = 0; age < this.held; age++)
      heap.copyWithin(
        to + ((this.slot - age + parts) % parts) * this.n,
        from + ((this.slot - age + this.parts) % this.parts) * this.n,
        from + ((this.slot - age + this.parts) % this.parts) * this.n + this.n)

    if (this.fdl) this._exports.h(this.fdl)

    this.fdl   = ptr
    this.parts = parts
  }


  reset() {
    this.prev.fill(0)
    this.slot = -1
    this.held = 0

    if (this.fdl)
      this.heap.fill(0, this.fdl >> 2, (this.fdl >> 2) + this.parts * this.n)
  }


  _convolve(ir, dest) {
    const ex  = this._exports
    const n   = this.n

    if (!ir.parts) return dest.fill(0)

    this.heap.fill(0, this._acc >> 2, (this._acc >> 2) + n)

    for (let p = 0; p < ir.parts; p++) {
      const age = (this.slot - p + this.parts) % this.parts
      ex.n(this._setup, this.fdl + age * n * 4, ir.ptr + p * n * 4, this._acc,
        1 / n)
    }

    ex.o(this._setup, this._acc, this._out, this._work, 1)

    // Only the second half of the product is free of the circular wrap
    const at = (this._out >> 2) + this.hop
    for (let i = 0; i < this.hop; i++) dest[i] = this.heap[at + i]
  }


  process(input, output) {
    const hop = this.hop
    const at  = this._scr >> 2

    // No impulse yet: the ring has no slots, and a modulo by zero would reach
    // the wasm heap as a NaN pointer -- which arrives there as zero
    if (!this.parts) return output.fill(0)

    this.slot = (this.slot + 1) % this.parts
    if (this.held < this.parts) this.held++

    for (let i = 0; i < hop; i++) this.heap[at + i]       = this.prev[i]
    for (let i = 0; i < hop; i++) this.heap[at + hop + i] = input[i]
    this.prev.set(input)

    this._exports.o(this._setup, this._scr,
      this.fdl + this.slot * this.n * 4, this._work, 0)

    this._convolve(this.ir[this.cur], output)

    if (!this.fade) return

    this._convolve(this.ir[this.cur ^ 1], this.mix)

    // Ramped across the block rather than stepped at its edge: a gain held for
    // 128 samples and then moved is a staircase, and the whole point here is
    // that a control can be moved while the tail is sounding.
    //
    // Linear, not equal power.  The two sides are the same input through nearly
    // the same impulse, so they add coherently and a power law would bump the
    // level in the middle of every move.
    const t0 = (this.span - this.fade) / this.span
    const st = 1 / (this.span * hop)

    for (let i = 0; i < hop; i++) {
      const t = t0 + st * i
      output[i] += (this.mix[i] - output[i]) * t
    }

    if (!--this.fade) this.cur ^= 1
  }
}
