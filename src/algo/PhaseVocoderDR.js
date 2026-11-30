// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {fastSqrt, fastSin, fastCos, makeVector} from './util.js'
import Random  from './Random.js'
import MinHeap from './MinHeap.js'


const principalArg = x => x - 2 * Math.PI * Math.round(x / (2 * Math.PI))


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
    const less      = (a, b) => this.priority[b] < this.priority[a]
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

    // Store hop values
    const hopAPrev = this.hopAPrev
    const hopSPrev = this.hopSPrev
    this.hopAPrev  = hopA
    this.hopSPrev  = hopS

    // Need 3 frames before we can compute centered tgrad
    if (++this.framesSeen < 3) return

    // Centered tgrad at frame n-1. Backward difference uses prev-frame
    // analysis hop (hopAPrev), forward uses current (hopA). Each principalArg
    // is normalized by its analysis hop, giving the per-sample deviation from
    // the bin centre; the centered estimate is the MEAN of the two, which is
    // then scaled by hopS and put back on the bin's own advance.
    //
    // Subtracting them instead cancels: a steady tone deviates by the same
    // amount forwards and backwards, so tgrad came out as `stationary * i`
    // alone and every partial was dragged onto its nearest bin centre.  At
    // 2048/48k that is 23.4Hz apart, and 440Hz came back as 445.3 -- a fifth
    // of a semitone sharp, whatever the stretch ratio (see test/samplebuffer.js).
    const expectPrev = 2 * Math.PI * hopAPrev / size
    const expectNext = 2 * Math.PI * hopA     / size
    const stationary = 2 * Math.PI * hopS     / size
    const invPrev    = 1 / (2 * hopAPrev)
    const invNext    = 1 / (2 * hopA)

    for (let i = 0; i < bins; i++) {
      const dF = principalArg(phaseN2[i] - phaseN1[i] - expectNext * i)
      const dB = principalArg(phaseN1[i] - phaseN0[i] - expectPrev * i)
      tgradN1[i] = hopS * (dF * invNext + dB * invPrev) + stationary * i
    }

    // Interior bins use avg of forward and backward principalArgs
    // Boundaries use phase * stretch
    const stretch = hopSPrev / hopAPrev
    const fgrad   = this.fgrad
    for (let i = 1; i < bins - 1; i++) {
      const dHi = principalArg(phaseN1[i + 1] - phaseN1[i - 0])
      const dLo = principalArg(phaseN1[i + 0] - phaseN1[i - 1])
      fgrad[i]  = (dHi + dLo) * 0.5 * stretch
    }
    fgrad[0]        = phaseN1[0] * stretch
    fgrad[bins - 1] = phaseN1[bins - 1] * stretch

    // Tolerance based on max of magN0 and magN1
    let maxMag = 0
    for (let i = 0; i < bins; i++) {
      if (maxMag < magN0[i]) maxMag = magN0[i]
      if (maxMag < magN1[i]) maxMag = magN1[i]
    }
    const magTol = this.tolerance * maxMag

    // Build I from frame n-1 magnitudes
    const inI      = this.inI
    const cumPhase = this.cumPhase
    let   inICount = 0
    for (let i = 0; i < bins; i++)
      if (magTol < magN1[i]) {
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
      real[i] = magN1[i] * fastCos(cumPhase[i])
      imag[i] = magN1[i] * fastSin(cumPhase[i])
    }
  }
}
