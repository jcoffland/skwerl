// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import FFT from './FFT.js'

const STEPS = 20        // thresholds a frame's candidates are scored over


// pYIN with Viterbi Hidden Markov Model
export default class PYIN {
  constructor(sampleRate, minFreq = 40, maxFreq = 1500) {
    this.rate = sampleRate
    this.minP = Math.floor(sampleRate / maxFreq)
    this.maxP = Math.ceil (sampleRate / minFreq)
    this.threshold = 0.15 // YIN threshold

    // HMM Transition Probabilities
    this.pStay = 0.99    // Prob of staying near current pitch
    this.pMove = 0.005   // Prob of a small pitch shift
    this.pJump = 0.005   // Prob of an octave/large jump

    // FFT for O(N log N) correlation.  Size is twice maxP rounded up to a
    // power of 2, so a window of half of it plus the longest lag still fits
    // without wrapping (see getCMNDF).
    const size = 1 << Math.ceil(Math.log2(this.maxP * 2))
    this.fft   = new FFT(size)
    this.win   = size >> 1
    this.ar    = new Float32Array(size)    // the window's spectrum
    this.ai    = new Float32Array(size)
  }


  // YIN's difference function as the paper states it: every lag compared over
  // the SAME window of `win` samples,
  //
  //   d(tau) = sum_j (x_j - x_{j+tau})^2  =  e(0) + e(tau) - 2 c(tau)
  //
  // so the dip at a periodic signal's period is a true zero.  The cross term
  // `c` is a zero-padded correlation through the FFT; the two energies are a
  // running sum.
  //
  // It was the frame's circular AUTOcorrelation, which wraps: at a lag of tau
  // the last tau products paired the frame's end with its start.  A pure
  // 110Hz sine never dipped under the threshold and was not found at all, and
  // what was found was up to 19 cents out (Joseph, 2026-09-24).
  getCMNDF(frame) {
    const maxP  = this.maxP
    const win   = this.win
    const fft   = this.fft
    const half  = fft.size >> 1
    const {ar, ai} = this
    const x     = i => i < frame.length ? frame[i] : 0
    const cmndf = new Float32Array(maxP)

    // The window alone, then the whole frame; conj(A) B back through the
    // inverse is c(tau) = sum over the window of x_j x_{j+tau}.  Nothing wraps:
    // the window and the longest lag together fit in the transform.
    fft.fft(frame.subarray(0, win), false)
    ar.set(fft.real)
    ai.set(fft.imag)
    fft.fft(frame, false)

    for (let i = 0; i <= half; i++) {
      const br = fft.real[i], bi = fft.imag[i]
      fft.real[i] = ar[i] * br + ai[i] * bi
      fft.imag[i] = ar[i] * bi - ai[i] * br
    }

    fft.ifft()
    const c = fft.real

    // e(0) is the window's energy; e(tau) slides one sample along per lag
    let e0 = 0
    for (let j = 0; j < win; j++) e0 += x(j) * x(j)

    // Cumulative Mean Normalized Difference Function
    let et  = e0
    let sum = 0
    cmndf[0] = 1

    for (let tau = 1; tau < maxP; tau++) {
      et += x(tau + win - 1) ** 2 - x(tau - 1) ** 2

      const d = Math.max(0, e0 + et - 2 * c[tau])
      sum += d
      cmndf[tau] = d / ((1 / tau) * sum || 1)
    }

    return cmndf
  }


  // Extract pitch candidates (Emissions), pYIN's way: for each threshold up to
  // `threshold`, the FIRST dip under it is the one YIN would pick, and it takes
  // that threshold's share.  A periodic signal dips as deep at every multiple
  // of its period as at the period itself, so a dip scored by its own depth
  // made each octave below as likely as the note -- the first dip is what says
  // which one is the period.
  getCandidates(frame) {
    const cmndf = this.getCMNDF(frame)
    const cand  = [{f: 0, prob: 0.1}] // Null/Silence state
    const dips  = []                  // local minima below threshold, by lag

    for (let tau = this.minP; tau < this.maxP - 1; tau++)
      if (cmndf[tau] < this.threshold && cmndf[tau] < cmndf[tau - 1] &&
          cmndf[tau] < cmndf[tau + 1]) dips.push(tau)

    const share = new Map

    for (let k = 1; k <= STEPS; k++) {
      const tau = dips.find(t => cmndf[t] < this.threshold * k / STEPS)
      if (tau != undefined) share.set(tau, (share.get(tau) ?? 0) + 1 / STEPS)
    }

    for (const [tau, prob] of share)
      cand.push({f: this.rate / this.interpolate(cmndf, tau), prob})

    return cand
  }


  // Parabolic interpolation for sub-sample frequency accuracy
  interpolate(arr, x) {
    let s0 = arr[x - 1], s1 = arr[x], s2 = arr[x + 1]
    return x + 0.5 * (s0 - s2) / (s0 - 2 * s1 + s2 || 1)
  }


  // Snaps a frequency to the nearest note in the allowed targetScale
  quantize(freq, targetScale = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
      root = 60) {
    if (!freq) return 0

    let semi = 12 * Math.log2(freq / 440) + 69
    let oct  = Math.floor((semi - root) / 12)
    let note = Math.round(semi - root) % 12
    if (note < 0) note += 12

    // Find closest allowed semitone
    let best = targetScale.reduce((prev, curr) => {
      return Math.abs(curr - note) < Math.abs(prev - note) ? curr : prev
    })

    let midi = root + (oct * 12) + best

    return 440 * Math.pow(2, (midi - 69) / 12)
  }


  // Processes buffer and returns a smoothed pitch map
  analyze(audioBuffer, hop) {
    const numFrames = Math.ceil(audioBuffer.length / hop)
    const obsMatrix = [] // Candidates per frame

    for (let i = 0; i < numFrames; i++) {
      const frame = audioBuffer.subarray(i * hop, i * hop + this.fft.size)
      obsMatrix.push(this.getCandidates(frame))
    }

    return this.viterbiDecode(obsMatrix)
  }


  // Finds the path that maximizes the product of Emissions and Transitions
  viterbiDecode(obsMatrix) {
    const len       = obsMatrix.length
    const viterbi   = []
    const backtrack = []

    // Initialize first frame
    viterbi[0]   = obsMatrix[0].map(c => Math.log(c.prob))
    backtrack[0] = new Int32Array(obsMatrix[0].length).fill(-1)

    for (let t = 1; t < len; t++) {
      viterbi[t]   = new Float32Array(obsMatrix[t].length)
      backtrack[t] = new Int32Array(obsMatrix[t].length)

      for (let j = 0; j < obsMatrix[t].length; j++) {
        let maxLogProb = -Infinity
        let bestPrev = 0

        for (let i = 0; i < obsMatrix[t - 1].length; i++) {
          const transProb =
            this.getTransProb(obsMatrix[t - 1][i].f, obsMatrix[t][j].f)
          const logProb   = viterbi[t - 1][i] + Math.log(transProb) +
            Math.log(obsMatrix[t][j].prob)

          if (maxLogProb < logProb) {
            maxLogProb = logProb
            bestPrev   = i
          }
        }

        viterbi[t][j]   = maxLogProb
        backtrack[t][j] = bestPrev
      }
    }

    // Backtrack to find the optimal path
    let lastIdx  = 0
    let maxFinal = -Infinity
    for (let i = 0; i < viterbi[len - 1].length; i++) {
      if (maxFinal < viterbi[len - 1][i]) {
        maxFinal = viterbi[len - 1][i]
        lastIdx  = i
      }
    }

    const path = new Float32Array(len)
    for (let t = len - 1; 0 <= t; t--) {
      path[t] = obsMatrix[t][lastIdx].f
      lastIdx = backtrack[t][lastIdx]
    }

    return path
  }


  getTransProb(f1, f2) {
    if (!f1 || !f2) return 0.01 // Silence transitions

    const ratio = Math.max(f1 / f2, f2 / f1)
    if (ratio < 1.05) return this.pStay                // Within a semitone
    if (Math.abs(ratio - 2.0) < 0.1) return this.pJump // Octave jump

    return this.pMove
  }
}
