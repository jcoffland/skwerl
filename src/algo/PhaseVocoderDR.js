import {fastSqrt, fastSin, fastCos} from './util.js'
import Random from './Random.js'


/**
 * Phase Vocoder Done Right (Průša & Holighaus, 2017)
 *
 * Phase correction via 2D phase gradient integration. Uses centered time
 * differences (1 frame of latency: outputs zero on the first call after
 * reset, then produces output corresponding to the previous input frame).
 *
 * State is kept for 3 analysis frames (n-2, n-1, n). The output for frame
 * n-1 uses the centered tgrad at n-1 (computed from phases at n-2, n-1, n).
 */
export default class PhaseVocoderDR {
  constructor(size, seed = 1) {
    const bins      = (size >> 1) + 1
    this.size       = size
    this.bins       = bins
    this.tol        = 1e-6
    this.rand       = new Random(seed)

    // Synthesis state
    this.cumPhase   = new Float32Array(bins) // synthesis phase at frame n-1

    // 3 frames of analysis state (rolling)
    this.phaseN0    = new Float32Array(bins) // analysis phase at n-2
    this.phaseN1    = new Float32Array(bins) // analysis phase at n-1
    this.phaseN2    = new Float32Array(bins) // analysis phase at n
    this.magN0      = new Float32Array(bins) // |X| at n-2
    this.magN1      = new Float32Array(bins) // |X| at n-1
    this.magN2      = new Float32Array(bins) // |X| at n

    // 2 frames of tgrad (rolling)
    this.tgradN0    = new Float32Array(bins) // centered tgrad at n-2
    this.tgradN1    = new Float32Array(bins) // centered tgrad at n-1

    this.fgrad      = new Float32Array(bins) // fgrad at n-1
    this.inI        = new Uint8Array(bins)

    // Max-heap stores keys only; priorities looked up via heapPrio.
    // Key layout (matches reference): k ∈ [0, bins) → prev-frame (time-prop
    // source), k ∈ [bins, 2*bins) → cur-frame (freq-prop source).
    // heapPrio[k] gives the magnitude at that (frame, bin) coordinate.
    this.heap       = new Int32Array(2 * bins)
    this.heapPrio   = new Float32Array(2 * bins)
    this.heapSize   = 0

    this.framesSeen = 0 // 0, 1: warmup. 2+: algorithm runs.
  }


  reset() {
    this.cumPhase.fill(0)
    this.phaseN0.fill(0); this.phaseN1.fill(0); this.phaseN2.fill(0)
    this.magN0.fill(0);   this.magN1.fill(0);   this.magN2.fill(0)
    this.tgradN0.fill(0); this.tgradN1.fill(0)
    this.framesSeen = 0
  }


  heapPush(key) {
    const heap = this.heap
    const prio = this.heapPrio
    const val  = prio[key]
    let   pos  = this.heapSize++

    while (pos > 0) {
      const parent = (pos - 1) >> 1
      if (prio[heap[parent]] >= val) break
      heap[pos] = heap[parent]
      pos = parent
    }
    heap[pos] = key
  }


  heapPop() {
    const heap = this.heap
    const prio = this.heapPrio
    const top  = heap[0]
    const n    = --this.heapSize
    if (n == 0) return top

    const key  = heap[n]
    const val  = prio[key]
    let   pos  = 0
    let   l    = 1

    while (l < n) {
      let m = l
      if (l + 1 < n && prio[heap[l + 1]] > prio[heap[l]]) m = l + 1
      if (prio[heap[m]] <= val) break
      heap[pos] = heap[m]
      pos = m
      l = (pos << 1) + 1
    }
    heap[pos] = key
    return top
  }


  process(real, imag, decHop, hopS) {
    const bins   = this.bins
    const size   = this.size
    const stretch = hopS / decHop

    // Roll analysis-state buffers left: N0 <- N1, N1 <- N2, N2 <- new
    const t0 = this.phaseN0, t1 = this.phaseN1, t2 = this.phaseN2
    const m0 = this.magN0,   m1 = this.magN1,   m2 = this.magN2
    this.phaseN0 = t1; this.phaseN1 = t2; this.phaseN2 = t0
    this.magN0   = m1; this.magN1   = m2; this.magN2   = m0

    // Roll tgrad buffers: N0 <- N1
    const g0 = this.tgradN0, g1 = this.tgradN1
    this.tgradN0 = g1; this.tgradN1 = g0

    // Read incoming spectrum into the new "n" slot
    const phaseN0 = this.phaseN0, phaseN1 = this.phaseN1, phaseN2 = this.phaseN2
    const magN0   = this.magN0,   magN1   = this.magN1,   magN2   = this.magN2
    for (let i = 0; i < bins; i++) {
      const re = real[i]
      const im = imag[i]
      magN2[i]   = fastSqrt(re * re + im * im)
      phaseN2[i] = Math.atan2(im, re)
    }

    this.framesSeen++

    // Need 3 frames of phase history before we can compute centered tgrad
    // at frame n-1. Until then, output zeros.
    if (this.framesSeen < 3) {
      for (let i = 0; i < bins; i++) real[i] = imag[i] = 0
      return
    }

    // Centered tgrad at frame n-1 (paper eq. 15): average of backward
    // (n-1 from n-2) and forward (n from n-1) heterodyned phase advances.
    // Note: the C reference at libpv/rtpghi.c uses subtraction here, which
    // appears to be a bug; the paper specifies a sum. Stationary signals
    // are unaffected by either, but non-stationary tgrad differs.
    const tgradN1 = this.tgradN1
    for (let i = 0; i < bins; i++) {
      const expect = 2 * Math.PI * decHop * i / size
      let dB = phaseN1[i] - phaseN0[i] - expect
      let dF = phaseN2[i] - phaseN1[i] - expect
      dB -= Math.round(dB / (2 * Math.PI)) * 2 * Math.PI
      dF -= Math.round(dF / (2 * Math.PI)) * 2 * Math.PI
      tgradN1[i] = hopS * (0.5 * (dB + dF) + expect) / decHop
    }

    // fgrad at n-1: matches reference. Interior bins use avg of forward
    // and backward princargs. Boundaries use phase * stretch (matches
    // reference; intent unclear but kept for fidelity).
    const fgrad = this.fgrad
    for (let i = 1; i < bins - 1; i++) {
      let dHi = phaseN1[i + 1] - phaseN1[i]
      let dLo = phaseN1[i]     - phaseN1[i - 1]
      dHi -= Math.round(dHi / (2 * Math.PI)) * 2 * Math.PI
      dLo -= Math.round(dLo / (2 * Math.PI)) * 2 * Math.PI
      fgrad[i] = (dHi + dLo) * 0.5 * stretch
    }
    fgrad[0]        = phaseN1[0] * stretch
    fgrad[bins - 1] = phaseN1[bins - 1] * stretch

    // Tolerance based on max of magN0 and magN1 (the two frames the heap
    // priorities are taken from).
    let maxMag = 0
    for (let i = 0; i < bins; i++) {
      if (maxMag < magN0[i]) maxMag = magN0[i]
      if (maxMag < magN1[i]) maxMag = magN1[i]
    }
    const abstol = this.tol * maxMag

    // Build I from frame n-1 magnitudes (the output frame).
    const inI      = this.inI
    const cumPhase = this.cumPhase
    const rand     = this.rand
    let   inICount = 0
    for (let i = 0; i < bins; i++) {
      if (magN1[i] > abstol) {
        inI[i] = 1
        inICount++
      } else {
        inI[i] = 0
        cumPhase[i] = rand.angle()
      }
    }

    // Populate heapPrio: keys [0, bins) → magN0 (prev), [bins, 2*bins) → magN1
    const heapPrio = this.heapPrio
    for (let i = 0; i < bins; i++) {
      heapPrio[i]        = magN0[i]
      heapPrio[i + bins] = magN1[i]
    }

    // Seed heap with prev-frame keys (time-prop sources). Keys < bins.
    this.heapSize = 0
    for (let i = 0; i < bins; i++)
      if (inI[i]) this.heapPush(i)

    // Heap-driven flood fill. Key < bins → time prop. Key >= bins → freq.
    // Quickbreak: exit as soon as all bins in I have been processed.
    const tgradN0 = this.tgradN0
    while (this.heapSize > 0 && inICount > 0) {
      const key = this.heapPop()

      if (key < bins) {
        const bin = key
        if (inI[bin]) {
          cumPhase[bin] = cumPhase[bin] + 0.5 * (tgradN0[bin] + tgradN1[bin])
          inI[bin] = 0
          inICount--
          this.heapPush(bin + bins)
        }
      } else {
        const bin = key - bins
        if (bin + 1 < bins && inI[bin + 1]) {
          cumPhase[bin + 1] = cumPhase[bin] + 0.5 * (fgrad[bin] + fgrad[bin + 1])
          inI[bin + 1] = 0
          inICount--
          this.heapPush(bin + 1 + bins)
        }
        if (bin > 0 && inI[bin - 1]) {
          cumPhase[bin - 1] = cumPhase[bin] - 0.5 * (fgrad[bin] + fgrad[bin - 1])
          inI[bin - 1] = 0
          inICount--
          this.heapPush(bin - 1 + bins)
        }
      }
    }

    // Reconstruct output spectrum: magN1 (frame n-1 magnitudes) + cumPhase.
    for (let i = 0; i < bins; i++) {
      const m = magN1[i]
      real[i] = m * fastCos(cumPhase[i])
      imag[i] = m * fastSin(cumPhase[i])
    }
  }
}
