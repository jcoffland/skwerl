// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import wasmUrl from './wavetable.wasm?url'

// SIMD lane stack for the Wavetable component -- see wavetable.c for what the
// kernel does and why it is worth doing there rather than here.
//
// Loaded the way FFT.js loads pffft: the main thread compiles and hands the
// module to the worklet, which calls attach().  A worklet cannot fetch.
//
// One instance per component.  The Farrow bank lives in the instance's memory,
// so WaveMorph builds straight into it and a block copies nothing but the
// per-lane and per-sample parameters.  `null` from create() means no kernel --
// no SIMD, or a frame size past what the module holds -- and the caller uses
// the JS reader instead.

const MAXW = 4096   // both must match wavetable.c
const MAXL = 64
const Q    = 4294967296

// Phase to Q0.32.  Wrapped first: the fraction is all the fixed-point form
// carries, and a phase at or past 1 would saturate rather than roll over.
// Rounded for the same reason the kernel rounds its increment -- this runs
// once per lane per block, and a bias here drifts too.  A phase that rounds up
// to 2^32 lands back on 0, which is the wrap.
const toQ = p => Math.round((p - Math.floor(p)) * Q) >>> 0


export default class WaveKernel {
  static module = null


  static async load() {
    if (!WaveKernel.module) {
      const resp = await fetch(wasmUrl)
      WaveKernel.module = await WebAssembly.compile(await resp.arrayBuffer())
    }

    return WaveKernel.module
  }


  static attach(module) {WaveKernel.module = module}


  // A kernel for one component, or null if this table cannot use it.  Says
  // once which way it went: silently reading in JS is a 2-3x difference, and
  // without this the only symptom is that nothing got faster.
  static create(size) {
    const say = msg => {
      if (WaveKernel.said) return
      WaveKernel.said = true
      console.log(`Wavetable: ${msg}`)
    }

    if (!WaveKernel.module)
      return say('SIMD kernel not loaded, reading in JS'), null

    if (MAXW < size)
      return say(`frame size ${size} is past the kernel's ${MAXW}, ` +
        'reading in JS'), null

    try {
      const kernel = new WaveKernel(size)
      say('SIMD kernel active')
      return kernel

    } catch (e) {
      return say(`SIMD kernel failed (${e.message}), reading in JS`), null
    }
  }


  constructor(size) {
    const ex = new WebAssembly.Instance(WaveKernel.module, {}).exports
    const f32 = new Float32Array(ex.memory.buffer)
    const u32 = new Uint32Array(ex.memory.buffer)

    this.size  = size
    this.lanes = ex.lanes
    this.reset = ex.reset
    this.done  = ex.finish

    // Views onto the module's own arrays
    this.bank  = f32.subarray(ex.p_bank() >> 2, (ex.p_bank() >> 2) + size * 8)
    this.phase = u32.subarray(ex.p_phase() >> 2, (ex.p_phase() >> 2) + MAXL)
    this.offq  = u32.subarray(ex.p_offq() >> 2, (ex.p_offq() >> 2) + MAXL)
    this.ratio = f32.subarray(ex.p_ratio() >> 2, (ex.p_ratio() >> 2) + MAXL)
    this.gainL = f32.subarray(ex.p_gainL() >> 2, (ex.p_gainL() >> 2) + MAXL)
    this.gainR = f32.subarray(ex.p_gainR() >> 2, (ex.p_gainR() >> 2) + MAXL)
    this.fade  = f32.subarray(ex.p_fade() >> 2, (ex.p_fade() >> 2) + MAXL)

    this.psum  = f32.subarray(ex.p_psum() >> 2, (ex.p_psum() >> 2) + _BLOCK_)
    this.pq    = u32.subarray(ex.p_pq() >> 2, (ex.p_pq() >> 2) + _BLOCK_)
    this.rst   = new Uint8Array(ex.memory.buffer, ex.p_rst(), _BLOCK_)

    this.outL  = f32.subarray(ex.p_outL() >> 2, (ex.p_outL() >> 2) + _BLOCK_)
    this.outR  = f32.subarray(ex.p_outR() >> 2, (ex.p_outR() >> 2) + _BLOCK_)
  }


  // Element offset of a level's bank within the shared array.  Levels run
  // size, size/2, ... so level k starts past 4 * (2*size - 2*(size >> k - 1)).
  levelOffset(k) {
    let o = 0
    for (let i = 0; i < k; i++) o += (this.size >> i) * 4
    return o
  }


  // Right shift turning a Q0.32 phase into a position in level k
  levelShift(k) {return 32 - Math.log2(this.size >> k)}


  // The block's restart phases and flags, and the increments summed through
  // each sample.  Summed here, in f64, so the kernel never integrates a
  // rounded increment -- see the note in lanes().
  samples(dbuf, pbuf, rst) {
    let acc = 0

    for (let s = 0; s < _BLOCK_; s++) {
      acc += dbuf[s]
      this.psum[s] = acc
      this.pq[s]   = toQ(pbuf[s])
      this.rst[s]  = rst[s]
    }
  }


  // One lane's parameters at slot `i`.  Slots are filled per level group, so
  // `i` is the position in the group, not the lane's index in the stack.
  lane(i, phase, ratio, off, gl, gr, fade) {
    this.phase[i] = toQ(phase)
    this.ratio[i] = ratio
    this.offq[i]  = toQ(off)
    this.gainL[i] = gl
    this.gainR[i] = gr
    this.fade[i]  = fade
  }


  // Silence the padding out to a multiple of four lanes
  pad(n, to) {
    for (let i = n; i < to; i++) {
      this.gainL[i] = this.gainR[i] = this.fade[i] = 0
      this.ratio[i] = 1
      this.phase[i] = this.offq[i] = 0
    }
  }


  // The phase a lane's accumulator reached, back as a 0..1 fraction
  phaseOf(i) {return this.phase[i] / Q}
}
