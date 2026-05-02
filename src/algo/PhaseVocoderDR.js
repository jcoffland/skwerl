import {fastSqrt, fastSin, fastCos, makeVector} from './util.js'
import Random  from './Random.js'
import MinHeap from './MinHeap.js'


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
    this.tolerance  = 1e-6
    this.rand       = new Random(seed)

    // Synthesis state
    this.cumPhase   = new Float32Array(bins) // synthesis phase at frame n-1

    // 3 frames of analysis state (rolling)
    this.phase      = makeVector(3, bins)
    this.mag        = makeVector(3, bins)

    // 2 frames of tgrad (rolling)
    this.tgrad      = makeVector(2, bins)

    this.fgrad      = new Float32Array(bins) // fgrad at n-1
    this.inI        = new Uint8Array(bins)

    // Max-heap stores keys only; priorities looked up via priority.
    // Key layout (matches reference): k ∈ [0, bins) → prev-frame (time-prop
    // source), k ∈ [bins, 2*bins) → cur-frame (freq-prop source).
    // priority[k] gives the magnitude at that (frame, bin) coordinate.
    const less = (a, b) => this.priority[b] < this.priority[a]
    this.heap       = new MinHeap(2 * bins, less)
    this.priority   = new Float32Array(2 * bins)

    this.framesSeen = 0 // 0, 1: warmup. 2+: algorithm runs.
  }


  reset() {
    this.cumPhase.fill(0)
    for (let i = 0; i < 3; i++) {
      this.phase[i].fill(0)
      this.mag[i].fill(0)
      if (i < 2) this.tgrad[i].fill(0)
    }
    this.framesSeen = 0
  }


  process(real, imag, hopA, hopS) {
    const bins    = this.bins
    const size    = this.size
    const stretch = hopS / hopA

    // Roll analysis-state buffers left: N0 <- N1, N1 <- N2, N2 <- new
    const phaseN2 = this.phase[0]
    const phaseN0 = this.phase[0] = this.phase[1]
    const phaseN1 = this.phase[1] = this.phase[2]
    this.phase[2] = phaseN2
    const magN2   = this.mag[0]
    const magN0   = this.mag[0]   = this.mag[1]
    const magN1   = this.mag[1]   = this.mag[2]
    this.mag[2]   = magN2

    // Roll tgrad buffers: N0 <- N1
    const tgradN1 = this.tgrad[0]
    const tgradN0 = this.tgrad[0] = this.tgrad[1]
    this.tgrad[1] = tgradN1

    // Compute magnitudes and phases
    for (let i = 0; i < bins; i++) {
      magN2[i]   = fastSqrt(real[i] * real[i] + imag[i] * imag[i])
      phaseN2[i] = Math.atan2(imag[i], real[i])
    }

    // Need 3 frames before we can compute centered tgrad
    if (++this.framesSeen < 3) return

    // Centered tgrad at frame n-1 (paper eq. 15): average of backward
    // (n-1 from n-2) and forward (n from n-1) heterodyned phase advances.
    // Note: the C reference at libpv/rtpghi.c uses subtraction here, which
    // appears to be a bug; the paper specifies a sum. Stationary signals
    // are unaffected by either, but non-stationary tgrad differs.
    for (let i = 0; i < bins; i++) {
      const expect = 2 * Math.PI * hopA * i / size
      let dB = phaseN1[i] - phaseN0[i] - expect
      let dF = phaseN2[i] - phaseN1[i] - expect
      dB -= Math.round(dB / (2 * Math.PI)) * 2 * Math.PI
      dF -= Math.round(dF / (2 * Math.PI)) * 2 * Math.PI
      tgradN1[i] = hopS * (0.5 * (dB + dF) + expect) / hopA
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

    // Tolerance based on max of magN0 and magN1
    let maxMag = 0
    for (let i = 0; i < bins; i++) {
      if (maxMag < magN0[i]) maxMag = magN0[i]
      if (maxMag < magN1[i]) maxMag = magN1[i]
    }
    const abstol = this.tolerance * maxMag

    // Build I from frame n-1 magnitudes
    const inI      = this.inI
    const cumPhase = this.cumPhase
    let   inICount = 0
    for (let i = 0; i < bins; i++)
      if (abstol < magN1[i]) {
        inI[i] = 1
        inICount++

      } else {
        inI[i]      = 0
        cumPhase[i] = this.rand.angle()
      }

    // Populate priority
    for (let i = 0; i < bins; i++) {
      this.priority[i]        = magN0[i]
      this.priority[i + bins] = magN1[i]
    }

    // Seed heap with previous frame keys. keys < bins
    this.heap.clear()
    for (let i = 0; i < bins; i++)
      if (inI[i]) this.heap.push(i)

    // Heap-driven flood fill. key < bins → time prop. bins <= key → freq
    // Exit when all bins in I have been processed
    while (this.heap.fill && 0 < inICount) {
      const key = this.heap.pop()

      if (key < bins) {
        const bin = key
        if (inI[bin]) {
          cumPhase[bin] = cumPhase[bin] + 0.5 * (tgradN0[bin] + tgradN1[bin])
          inI[bin] = 0
          inICount--
          this.heap.push(bin + bins)
        }

      } else {
        const bin = key - bins

        if (bin + 1 < bins && inI[bin + 1]) {
          cumPhase[bin + 1] =
            cumPhase[bin] + 0.5 * (fgrad[bin] + fgrad[bin + 1])
          inI[bin + 1] = 0
          inICount--
          this.heap.push(bin + 1 + bins)
        }

        if (0 < bin && inI[bin - 1]) {
          cumPhase[bin - 1] =
            cumPhase[bin] - 0.5 * (fgrad[bin] + fgrad[bin - 1])
          inI[bin - 1] = 0
          inICount--
          this.heap.push(bin - 1 + bins)
        }
      }
    }

    // Reconstruct output spectrum
    for (let i = 0; i < bins; i++) {
      const mag = magN1[i]
      real[i] = mag * fastCos(cumPhase[i])
      imag[i] = mag * fastSin(cumPhase[i])
    }
  }
}
