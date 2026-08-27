// Streaming TD-PSOLA pitch shift, after Moulines & Charpentier.
//
// Analysis marks are CHAINED by cross-correlation, as Praat marks pulses:
// each new mark is the position near the predicted one (previous mark + the
// tracked period) whose neighbourhood best matches the previous mark's.
// Self-similarity is the one thing a periodic component keeps on composite
// material -- peak-picking instead (raw or lowpassed) snaps to whatever else
// is loud, and a mark stream with 30% quarter-period errors turns every
// grain width and synthesis step to garbage.  The search stays within
// per/5 of the prediction, so mark spacing is bounded by construction, and
// placement waits until every candidate's window is fully written.  The
// chain is ANCHORED at the amplitude extremum on every voiced onset, as
// Praat anchors its pulse chain: the window must centre the pulse, or every
// grain carries its energy where the window weighs it down.
//
// Synthesis marks are a NEW grid whose step is the local
// MARK-MEASURED period over the ratio -- so at ratio 1 the grid tracks the
// marks exactly and reconstruction is exact -- and each takes the grain of
// the nearest analysis mark in time.  Two ways to get this wrong, both
// audible: stepping the grid by the integer detector's period instead of the
// marks' lets it drift against the signal, so the source flips mid-stream
// and the phase wanders; and anchoring the grid TO the mark times hands
// every grain src == dst, which windows the input instead of shifting it.
//
// Grain half-widths follow Praat's copyBell2: the spacing to the adjacent
// SYNTHESIS mark, clamped by the spacing to the adjacent SOURCE mark --
// min(target, source) per side.  Complementary halves then sum to ~1 on
// their own.  Wider than the source period buries the new comb (an octave
// down stops shifting); the window sum is still divided out where it tops 1,
// and never boosted where it does not: amplifying a lone taper would hand
// the gaps between grains the input's periodicity back.
//
// Unpitched input (period 0) flows through the SAME grain pipeline with the
// ratio forced to 1: identity through the grid is exact, so it emerges as a
// clean delayed copy, and every voiced/unvoiced boundary is a windowed
// overlap-add rather than a stream switch.  That is Praat's policy -- shift
// the pitched material, pass the rest -- and granulating noise at a held
// period instead is precisely what makes a mix squeal.  The raw passthrough
// plays only while a fresh grid's first grains have yet to reach the read
// head.
//
// Streaming bookkeeping, in absolute sample time:
//   time            input write head.
//   time-maxPeriod  where grains land as it passes their centre, so grain
//                   reads stay in already-written buf region.
//   time-2*maxPeriod  the output read head; every grain reaching a sample
//                   has fired before it is emitted.

export default class PSOLA {
  constructor(size = 4096, maxPeriod = 800) {
    this.size      = size
    this.maxPeriod = maxPeriod

    this.mask   = size - 1
    this.buf    = new Float32Array(size)
    this.outBuf = new Float32Array(size)
    this.winBuf = new Float32Array(size)
    this.ccRef  = new Float32Array(200)   // last mark's neighbourhood

    this.markT = new Float64Array(16)   // absolute mark times, markN counted
    this.reset()
  }


  reset() {
    this.buf.fill(0)
    this.outBuf.fill(0)
    this.winBuf.fill(0)
    this.markT.fill(0)
    this.time      = 0
    this.period    = 0
    this.markN     = 0
    this.sinceMark = 0
    this.synthT    = -1    // next synthesis mark; -1 = no grid
    this.lastT     = -1    // previous synthesis mark
    this.srcI      = 0     // analysis mark the last grain came from
    this.readyT    = 0     // where the grid's grains start covering
    this.heldPer   = 480   // mark clock while unpitched, ~10ms until known
    this.wasVoiced = false
    this.rechain   = true  // anchor the mark chain on the next placement
  }


  // The next mark: the position within per/5 of the prediction whose
  // W-sample neighbourhood best correlates with the last mark's.  Coarse
  // search every 2 samples, then the two neighbours of the winner.
  _ccMark(last, per, W) {
    const mask = this.mask
    const half = W >> 1
    const ref  = this.ccRef

    let ra = 0
    for (let i = 0; i < W; i++) {
      const v = this.buf[(last - half + i) & mask]
      ref[i] = v
      ra += v * v
    }

    const reach = (per / 5) | 0
    const p     = last + Math.round(per)
    let best = -Infinity, bestT = p

    const score = t => {
      let num = 0, bb = 0
      for (let i = 0; i < W; i++) {
        const v = this.buf[(t - half + i) & mask]
        num += ref[i] * v
        bb  += v * v
      }
      return num / Math.sqrt((ra + 1e-9) * (bb + 1e-9))
    }

    for (let t = p - reach; t <= p + reach; t += 2) {
      const c = score(t)
      if (best < c) {best = c; bestT = t}
    }
    for (const t of [bestT - 1, bestT + 1]) {
      const c = score(t)
      if (best < c) {best = c; bestT = t}
    }
    return bestT
  }


  // OLA grain: signal around `src` under a raised-cosine window rising over L
  // and falling over R, into outBuf around `dst`; the window into winBuf.
  // Complementary rise and fall sum to 1, so at ratio 1 the overlap-add is
  // exact; the smooth ends keep grain edges out of the spectrum.
  splatGrain(src, dst, L, R) {
    const mask = this.mask
    const wL   = Math.PI / L
    const wR   = Math.PI / R

    for (let i = -L; i <= R; i++) {
      const w  = 0.5 + 0.5 * Math.cos(i < 0 ? i * wL : i * wR)
      const ip = (src + i) & mask
      const op = (dst + i) & mask
      this.outBuf[op] += w * this.buf[ip]
      this.winBuf[op] += w
    }
  }


  // `period` is the caller's fractional period for this block -- a
  // PitchTracker's, shared across channels -- and 0 means unvoiced.  PSOLA
  // does no detection of its own: an integer autocorrelation lag is ±29
  // cents at 800Hz and falls octaves on real audio, and every caller
  // already tracks pitch better than that.
  process(input, output, pitch, period) {
    const mask = this.mask

    this.period = period

    // Worst-case bound: a legitimate +60st splats ~64 grain samples per
    // sample, and a degenerate mark stream -- a period flip-flopping on
    // polyphonic material -- must cost a re-anchor, not a half-million-sample
    // burst
    let budget = 64 * _BLOCK_

    for (let s = 0; s < _BLOCK_; s++) {
      this.buf[this.time & mask] = input[s]

      // The mark clock never stops: unpitched input keeps the last good
      // period, so it flows through the grid as identity grains
      const per = this.period
      if (per) this.heldPer = per
      const markPer = this.heldPer

      const readP = (this.time - 2 * this.maxPeriod) & mask
      const pass  = this.buf[readP]

      {
        // Chain the next mark once every candidate's window has been
        // written: prediction, plus per/5 of search, plus half a window
        const W     = Math.min(markPer & ~1, 200)
        const reach = ((markPer / 5) | 0) + (W >> 1) + 2

        // Each voiced onset re-anchors the chain on the energy peak: the
        // window must CENTRE the pulse, or every grain carries its energy
        // where the window weighs it down and the shift loses level.  Praat
        // anchors its pulse chain at the amplitude extremum the same way.
        if (per && !this.wasVoiced) this.rechain = true
        this.wasVoiced = !!per

        this.sinceMark++
        if (markPer + reach <= this.sinceMark) {
          const last = this.markN ? this.markT[(this.markN - 1) & 15] : -1
          let m
          // The anchor still owes the grid a sane spacing: a peak right
          // beside the previous mark would make 2-sample grains at 4-sample
          // steps -- a zap at every voicing boundary.  If the window has
          // not opened yet, keep the chain and retry next period.
          const from = Math.max(last + Math.round(0.7 * markPer),
            this.time - (markPer | 0))

          if ((this.rechain || last < 0) && from < this.time) {
            let best = -1
            m = from
            for (let t = from; t <= this.time; t++) {
              const v = Math.abs(this.buf[t & mask])
              if (best < v) {best = v; m = t}
            }
            this.rechain = false
          } else m = this._ccMark(last, markPer, W)
          this.markT[this.markN++ & 15] = m
          this.sinceMark = this.time - m
        }

        // Fire every synthesis mark the landing position has reached
        const wt = this.time - this.maxPeriod

        if (this.markN) {
          const newestI = this.markN - 1
          const newest  = this.markT[newestI & 15]
          const lo      = Math.max(0, this.markN - 14)

          // A missing or stale grid restarts at the newest mark, which is
          // always still ahead of the landing position since a period never
          // exceeds maxPeriod.  Only a FRESH pipe plays passthrough until
          // its grains arrive; a mid-stream restart leaves readyT alone --
          // the old grains' tails taper out on their own, and switching to
          // the raw stream mid-tail is a splice, audible as a zap wherever
          // the two differ.
          if (this.synthT < 0) {
            this.synthT = newest
            this.lastT  = -1
            this.srcI   = newestI
            this.readyT = newest
          } else if (this.synthT < wt - this.maxPeriod ||
              newest + 2 * this.maxPeriod < this.synthT) {
            this.synthT = newest
            this.lastT  = -1
            this.srcI   = newestI
          }

          if (this.srcI < lo) this.srcI = lo

          // The burst cap is a backstop: leftover fires carry into the next
          // sample, so a degenerate state costs bounded time, never a spike
          let burst = 4
          while (this.synthT <= wt && burst--) {
            // No pitch, no shift: identity grains, windowed into the same
            // stream, so the boundary is an overlap-add and not a splice
            const ratio = per ? Math.pow(2, pitch[s] / 12) : 1

            // The nearest analysis mark to this synthesis mark
            let i = this.srcI
            while (i < newestI &&
                Math.abs(this.markT[(i + 1) & 15] - this.synthT) <=
                Math.abs(this.markT[i & 15] - this.synthT)) i++
            while (lo < i &&
                Math.abs(this.markT[(i - 1) & 15] - this.synthT) <
                Math.abs(this.markT[i & 15] - this.synthT)) i--

            // Never read past the write head: with a long period the
            // nearest mark's fall reaches into ring-stale audio from a lap
            // ago -- a faint zipper under bass.  An earlier mark carries
            // the same content one cycle sooner.
            while (lo < i && this.time < this.markT[i & 15] +
                (i < newestI ? this.markT[(i + 1) & 15] - this.markT[i & 15]
                  : markPer))
              i--
            this.srcI = i

            const m     = this.markT[i & 15]
            const mPrev = lo < i      ? this.markT[(i - 1) & 15] : m - markPer
            const mNext = i < newestI ? this.markT[(i + 1) & 15] : m + markPer
            const step  = (mNext - m) / ratio

            // A degenerate step -- marks gone bad under a period jump --
            // jumps the grid to the newest mark rather than spinning; the
            // pipe stays live, so nothing splices
            if (!(1 <= step)) {
              this.synthT = newest
              this.srcI   = newestI
              break
            }

            // Praat's copyBell2 rule: the requested half-width is the
            // spacing to the adjacent SYNTHESIS mark, clamped by the
            // spacing to the adjacent SOURCE mark -- min(target, source)
            // per side.  Complementary halves then sum to ~1 on their own;
            // wider than the source period buries the new comb, wider than
            // the target spacing stacks overlap that only normalization
            // can take back out.
            const Lout = this.lastT < 0 ? step : this.synthT - this.lastT
            let L = Math.round(Math.min(Lout, m - mPrev))
            let R = Math.round(Math.min(step, mNext - m))
            if (L < 2) L = 2
            if (R < 2) R = 2
            if (this.maxPeriod < L) L = this.maxPeriod
            if (this.maxPeriod < R) R = this.maxPeriod
            // Last resort at the chain's very start: taper what exists
            if (this.time < m + R) R = Math.max(2, this.time - m)

            if ((budget -= L + R) < 0) {
              this.synthT = newest
              this.srcI   = newestI
              break
            }

            this.splatGrain(Math.round(m), Math.round(this.synthT), L, R)

            this.lastT  = this.synthT
            this.synthT += step
          }
        }

        // An empty pipe -- a grid whose first grain has not reached the read
        // head yet -- plays the raw passthrough instead of silence
        if (this.readyT <= this.time - 2 * this.maxPeriod) {
          const wsum = this.winBuf[readP]
          output[s] = 1 < wsum ? this.outBuf[readP] / wsum : this.outBuf[readP]
        } else output[s] = pass
      }

      this.outBuf[readP] = 0
      this.winBuf[readP] = 0
      this.time++
    }
  }
}
