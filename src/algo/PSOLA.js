// Streaming TD-PSOLA pitch shift, matching sannawag/TD-PSOLA reference.
//
// Reference (offline) algorithm:
//   peaks       = analysis pitch marks at period spacing on input.
//   new_peaks   = output pitch marks; peak-index advances 1/ratio per fire,
//                 sample position linear-interpolated between adjacent input peaks.
//   For each new_peak[j]:
//     i = nearest input peak.
//     P1[0], P1[1] = distances to adjacent new_peaks (left, right).
//     OLA signal[peaks[i] - P1[0] : peaks[i] + P1[1]] (triangular window)
//     into  new_signal[new_peaks[j] - P1[0] : new_peaks[j] + P1[1]].
//
// Streaming bookkeeping:
//   ptr           input write head, advances 1/sample.
//   outWritePtr   shared-time position where grains land; lags ptr by maxPeriod
//                 so grain reads stay in already-written buf region.
//   outReadPtr    output read head; lags outWritePtr by maxPeriod so all grains
//                 reaching a sample have fired before it's emitted.
//
//   Right-neighbor distance P1[1] isn't known at fire j until fire j+1 happens.
//   We defer: each fire computes P1 for the *previous* new_peak and splats it.

export default class PSOLA {
  constructor(size, anaSize, anaHop, minPeriod = 48, maxPeriod = 800) {
    this.size      = size
    this.anaSize   = anaSize
    this.anaHop    = anaHop
    this.minPeriod = minPeriod
    this.maxPeriod = maxPeriod

    this.mask        = size - 1
    this.buf         = new Float32Array(size)
    this.outBuf      = new Float32Array(size)
    this.ptr         = 0
    this.outWritePtr = (size -     maxPeriod) & this.mask
    this.outReadPtr  = (size - 2 * maxPeriod) & this.mask

    this.anaBuf    = new Float32Array(anaSize)
    this.anaPtr    = 0
    this.period    = 0

    this.marks     = new Int32Array(8).fill(-1)
    this.markHead  = 0
    this.sinceMark = 0

    // Output mark scheduling.
    // peakIdxRef advances by 1/ratio per fire, in peak-index space.
    // Sample position derived as peaks[left]*(1-w) + peaks[right]*w.
    this.peakIdxRef    = 0
    this.outMarkAccum  = 0
    this.prevNewPeak   = -1   // sample position of previous new_peak (deferred splat)
    this.prevOldPeak   = -1   // input mark chosen for the previous new_peak
    this.prevSpacingL  = 0    // left half-width for the deferred grain
  }


  detectPeriod(buf, len) {
    const min = this.minPeriod
    const max = Math.min(this.maxPeriod, len >> 1)

    let r0 = 0
    for (let i = 0; i < len; i++)
      r0 += buf[i] * buf[i]

    if (r0 < 1e-8) return 0

    let crossed = false
    let bestLag = 0
    let bestVal = 0

    for (let lag = min; lag <= max; lag++) {
      let sum = 0
      for (let i = 0; i < len - lag; i++)
        sum += buf[i] * buf[i + lag]

      if (!crossed && sum < 0) crossed = true

      if (crossed && bestVal < sum) {
        bestVal = sum
        bestLag = lag
      }

      if (crossed && 0 < bestLag && sum < bestVal * 0.9) break
    }

    return bestVal < r0 * 0.3 ? 0 : bestLag
  }


  // Refine mark to local |x| peak within ±range of ptr.
  refineMark(ptr, range) {
    const mask = this.mask
    let   best  = 0
    let   bestI = ptr

    for (let i = -range; i <= range; i++) {
      const p = (ptr + i + this.size) & mask
      const a = Math.abs(this.buf[p])
      if (best < a) { best = a; bestI = p }
    }
    return bestI
  }


  // Find input mark whose ring position is nearest to target.
  nearestMark(target) {
    const size = this.size
    const mask = this.mask
    let   best  = -1
    let   bestD = size

    for (let i = 0; i < this.marks.length; i++) {
      const m = this.marks[i]
      if (m < 0) continue
      let d = (target - m + size) & mask
      if (size >> 1 < d) d = size - d
      if (d < bestD) { bestD = d; best = m }
    }
    return best
  }


  // OLA grain: read signal[oldPeak - L : oldPeak + R] (triangular window
  // ramping 0->1 over L, then 1->0 over R) into outBuf[newPeak - L : newPeak + R].
  splatGrain(oldPeak, newPeak, L, R) {
    const mask = this.mask
    const size = this.size
    const invL = 1 / L
    const invR = 1 / R

    for (let i = -L; i < 0; i++) {
      const w  = (L + i) * invL
      const ip = (oldPeak + i + size) & mask
      const op = (newPeak + i + size) & mask
      this.outBuf[op] += w * this.buf[ip]
    }
    for (let i = 0; i <= R; i++) {
      const w  = (R - i) * invR
      const ip = (oldPeak + i + size) & mask
      const op = (newPeak + i + size) & mask
      this.outBuf[op] += w * this.buf[ip]
    }
  }


  process(input, output, pitch) {
    const size = this.size
    const mask = this.mask

    for (let s = 0; s < _BLOCK_; s++) {
      // Period analysis
      this.anaBuf[this.anaPtr++] = input[s]
      if (this.anaSize <= this.anaPtr) {
        this.period = this.detectPeriod(this.anaBuf, this.anaSize)
        this.anaBuf.copyWithin(0, this.anaHop)
        this.anaPtr = this.anaSize - this.anaHop
      }

      this.buf[this.ptr] = input[s]

      const period = this.period
      if (period) {
        // Place input pitch mark every `period` samples, refined to local peak.
        this.sinceMark++
        if (period <= this.sinceMark) {
          const m = this.refineMark(this.ptr, period >> 2)
          this.marks[this.markHead] = m
          this.markHead = (this.markHead + 1) % this.marks.length
          this.sinceMark = (this.ptr - m + size) & mask
        }

        // Fire output marks at period/ratio spacing in sample time.
        this.outMarkAccum--
        if (this.outMarkAccum <= 0) {
          const ratio   = Math.pow(2, pitch[s] / 12)
          const spacing = period / ratio

          // New synthesis peak position = outWritePtr (shared-time).
          const newPeak = this.outWritePtr
          const oldPeak = this.nearestMark(newPeak)

          // If we have a previous new_peak, splat it now that we know its right
          // half-width (= distance from prevNewPeak to newPeak).
          if (0 <= this.prevNewPeak && 0 <= this.prevOldPeak) {
            let R = (newPeak - this.prevNewPeak + size) & mask
            if (R < 1) R = 1
            this.splatGrain(this.prevOldPeak, this.prevNewPeak, this.prevSpacingL, R)
          }

          this.prevSpacingL = (this.prevNewPeak < 0)
            ? Math.max(1, Math.round(spacing))
            : ((newPeak - this.prevNewPeak + size) & mask)
          this.prevNewPeak  = newPeak
          this.prevOldPeak  = oldPeak

          this.outMarkAccum += spacing
        }

        output[s] = this.outBuf[this.outReadPtr]
      } else {
        // Unvoiced: passthrough delayed by 2*maxPeriod to match voiced latency.
        const dp = (this.ptr - 2 * this.maxPeriod + size) & mask
        output[s] = this.buf[dp]
        this.sinceMark    = 0
        this.outMarkAccum = 0
        this.prevNewPeak  = -1
        this.prevOldPeak  = -1
      }

      this.outBuf[this.outReadPtr] = 0
      this.outReadPtr  = (this.outReadPtr  + 1) & mask
      this.outWritePtr = (this.outWritePtr + 1) & mask
      this.ptr         = (this.ptr         + 1) & mask
    }
  }
}
