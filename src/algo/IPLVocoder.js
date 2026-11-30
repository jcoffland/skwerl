// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {fastSin, fastCos, fastSqrt} from './util.js'


/**
 * Identity Phase Locking Vocoder (Laroche & Dolson, eq. 8)
 *
 * Operates in place on a half-spectrum (bins = size/2 + 1) of complex values
 * stored as parallel real/imag arrays. Advances synthesis phase only at
 * spectral peaks; non-peak bins inherit the peak's rotation as a single
 * complex multiply.
 */
export default class IPLVocoder {
  constructor(size) {
    const bins     = (size >> 1) + 1
    this.size      = size
    this.bins      = bins
    this.phaseStep = Math.PI * 2 / size

    this.prevPhase = new Float32Array(bins)
    this.cumPhase  = new Float32Array(bins)
    this.mags      = new Float32Array(bins)
    this.peaks     = new Int32Array(bins)
  }


  reset() {
    this.prevPhase.fill(0)
    this.cumPhase.fill(0)
  }


  process(real, imag, hopA, hopS) {
    const bins      = this.bins
    const expect    = 2 * Math.PI * hopA / this.size
    const mags      = this.mags
    const prevPhase = this.prevPhase
    const cumPhase  = this.cumPhase
    const peaks     = this.peaks
    const phaseStep = this.phaseStep

    // Squared magnitude is sufficient for peak finding
    for (let i = 0; i < bins; i++) {
      const xReal = real[i]
      const xImag = imag[i]
      mags[i] = xReal * xReal + xImag * xImag
    }

    // Find spectral peaks (4-neighbor test)
    let peakCount = 0
    for (let i = 2; i < bins - 2; i++)
      if (mags[i - 2] <= mags[i] && mags[i - 1] <= mags[i] &&
          mags[i + 1] <= mags[i] && mags[i + 2] <= mags[i])
        peaks[peakCount++] = i

    if (!peakCount) {
      for (let i = 0; i < bins; i++) real[i] = imag[i] = 0
      return
    }

    // Pass 1: advance synthesis phase (eq. 1 + eq. 2) at peak bins only.
    // Does not touch real/imag so X_peak remains intact for pass 2.
    for (let p = 0; p < peakCount; p++) {
      const i      = peaks[p]
      const phase  = Math.atan2(imag[i], real[i])
      let   delta  = phase - prevPhase[i]
      delta       -= i * expect
      delta       -= Math.round(delta / (2 * Math.PI)) * 2 * Math.PI
      const err    = delta / expect
      cumPhase[i] += hopS * (i + err) * phaseStep
      prevPhase[i] = phase
    }

    // Pass 2: spectrum reconstruction. Walk bins; when entering a new
    // peak's region of influence (nearest peak by bin distance), compute
    // Z = Y_peak / X_peak as a local using the still-intact X_peak, then
    // write Y_peak. Non-peaks in the region get Y[i] = Z * X[i].
    let peakIdx     = 0
    let zReal       = 0
    let zImag       = 0
    let regionReady = false

    for (let i = 0; i < bins; i++) {
      // Advance to the nearest peak for this bin
      while (peakIdx < peakCount - 1 &&
          Math.abs(i - peaks[peakIdx + 1]) < Math.abs(i - peaks[peakIdx])) {
        peakIdx++
        regionReady = false
      }

      // Entered a new region: compute Z and write Y_peak
      if (!regionReady) {
        const peak  = peaks[peakIdx]
        const xReal = real[peak]
        const xImag = imag[peak]
        const mag   = fastSqrt(mags[peak])
        const yReal = mag * fastCos(cumPhase[peak])
        const yImag = mag * fastSin(cumPhase[peak])
        const inv   = 1 / (xReal * xReal + xImag * xImag + 1e-20)
        zReal       = (yReal * xReal + yImag * xImag) * inv
        zImag       = (yImag * xReal - yReal * xImag) * inv
        real[peak]  = yReal
        imag[peak]  = yImag
        regionReady = true
      }

      if (i == peaks[peakIdx]) continue

      const xReal = real[i]
      const xImag = imag[i]
      real[i]     = zReal * xReal - zImag * xImag
      imag[i]     = zReal * xImag + zImag * xReal
    }
  }
}
