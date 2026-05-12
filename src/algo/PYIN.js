import FFT from './FFT.js'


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

    // FFT for O(N log N) Autocorrelation
    // Size is maxP rounded up to power of 2
    const size = 1 << Math.ceil(Math.log2(this.maxP * 2))
    this.fft   = new FFT(size)
  }


  // Perform O(N log N) Difference Function using Wiener-Khinchin
  getCMNDF(frame) {
    const cmndf = new Float32Array(this.maxP)

    // Get Autocorrelation via FFT
    // r(tau) = IFFT( |FFT(x)|^2 )
    const r = this.fft.getAutocorrelation(frame)
    const r0 = r[0]

    // Difference Function: d(tau) = r(0) + r(0) - 2 * r(tau)
    const diff = new Float32Array(this.maxP)
    for (let tau = 0; tau < this.maxP; tau++)
      diff[tau] = r0 + r0 - 2 * r[tau]

    // Cumulative Mean Normalized Difference Function
    cmndf[0] = 1
    let sum = 0
    for (let tau = 1; tau < this.maxP; tau++) {
      sum += diff[tau]
      cmndf[tau] = diff[tau] / ((1 / tau) * sum || 1)
    }

    return cmndf
  }


  // Extract pitch candidates (Emissions)
  getCandidates(frame) {
    const cmndf = this.getCMNDF(frame)
    const cand  = [{f: 0, prob: 0.1}] // Null/Silence state

    for (let tau = this.minP; tau < this.maxP - 1; tau++)
      // Find local minima below threshold
      if (cmndf[tau] < this.threshold && cmndf[tau] < cmndf[tau - 1] &&
          cmndf[tau] < cmndf[tau + 1]) {
        let refined = this.interpolate(cmndf, tau)
        cand.push({f: this.rate / refined, prob: 1.0 - cmndf[tau]})
      }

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
