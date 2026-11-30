// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Detect and conceal impulsive damage -- vinyl crackle, dropouts, a bad edit.
// A click cannot be filtered out: anything linear that removes it removes the
// music under it too.  So the bad samples are found, thrown away, and replaced
// with what the signal around them says should have been there.
//
// Every part of it comes from one AR (LPC) model of the recent signal, refit
// every HOP samples over the last WIN of OUTPUT:
//
//  - Detection is the prediction residual.  Music is predictable, a click is
//    not, so a click is a spike in the residual.  Nothing simpler will do: a
//    bandpass detector cannot tell a click from a hi-hat, because both are
//    broadband and brief.  It runs in two stages -- a cheap per-sample test
//    against the floor the fit reports, then a confirmation in flag() against
//    the local one, which is the test that holds up where the signal is not
//    stationary.
//  - The ONSET is the same residual read BACKWARD, off the lookahead.  How far
//    the damage rings on past it is not knowable -- see flag().
//  - Repair is least-squares (LSAR) interpolation under the same model:
//    minimize the residual over the gap given the known samples each side.
//    The normal equations come out Toeplitz in R, the coefficients' own
//    autocorrelation, and banded at the model order -- so a gap is a banded
//    Cholesky rather than a dense solve.
//
// The forward predictors are taken from the repaired output, never the input,
// so a REPAIRED click cannot corrupt the model or the residual that follows it.
// Damage that is declined gets no such protection -- it is passed through, and
// passing it writes it into that same history -- so a decline has to stand down
// until the run has left the predictors' window.  See flag().
//
// The gap's right-hand known samples come from the lookahead, which is why this
// costs latency at all, and why the latency follows the width setting: filling
// damage means having seen past it, and nothing gets around that.
//
// `maxWid` is not a limit on what this can reach so much as a statement of what
// the caller wants destroyed, and it runs to 100ms.  Nothing local tells a 100ms
// scratch from a 100ml cymbal crash -- both are broadband and both are
// unpredictable -- so the cap is where that decision is made.  Small, and
// anything that wide runs past it and is passed untouched, which is what keeps
// transients safe by default.  Opened up, wide damage is repaired and a crash
// is damage too.
//
// What a wide fill produces is a smooth hole, not a reconstruction: the model
// carries the signal a few hundred samples in from each edge and decays to
// silence between.  That is the useful answer for a scratch, and it is what the
// exact solve converges to anyway -- see stretch().
//
// One instance per channel: damage is rarely the same in both, and a linked
// repair would move the stereo image.  Everything here is counted in samples,
// so it needs no sample rate.
const ORDER = 32       // AR model order
const WIN   = 1024     // samples the model is fit over
const HOP   = 512      // ...and refit every
const MAXW  = 9600     // widest gap repairable -- 100ms at 96k
const EXACT = 512      // ...and the widest the exact solve is spent on
const PAD   = 2        // samples added past a detected run
const SIZE  = 16384    // ring; WIN of history plus the widest lookahead
const MASK  = SIZE - 1
const WATCH = ORDER    // samples of support the repair leans on; see flag()
const HOTS  = 16       // ...how many of them looking damaged refuse the repair
const GAP   = 4        // cool samples in a row that end the damage
const LOUD  = 4        // ...over the bar before a fill may be widened; see flag()
const SCAN  = 192      // samples of HISTORY the local floor is taken over
const FADE  = 256      // crossfade when the lookahead moves; see relook()
const FLOOR = 1e-5     // a residual under this is silence, not a click
const RIDGE = 1.000001 // white-noise correction on the fit; see fit()
const SOLVE = 1.000001 // ...and the interpolation matrix's own

// Far enough ahead for the widest scan flag() makes, plus the ORDER samples
// each of those residuals reads past itself.  It follows the width setting
// rather than sitting at the maximum, because the maximum is 100ms and nobody
// repairing a 0.15ms click should pay 100ms of delay for the option.
export const MAX_WIDTH = MAXW
export const lookFor = wid =>
  Math.min(Math.max(wid, 1), MAXW) + 2 * WATCH + ORDER + PAD + 2


// The solve and the fit are scratch-heavy and one repair runs at a time, so
// every channel of every voice shares one workspace.
export const workspace = () => {
  const win = new Float32Array(WIN)
  let pow = 0

  for (let i = 0; i < WIN; i++) {
    win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (WIN - 1))
    pow   += win[i] * win[i] / WIN
  }

  return {
    win, pow,
    mag: new Float64Array(SCAN),
    seg: new Float32Array(WIN),
    ac:  new Float64Array(ORDER + 1),
    tmp: new Float64Array(ORDER + 1),
    L:   new Float64Array(EXACT * (ORDER + 1)),
    b:   new Float64Array(EXACT),
    u:   new Float64Array(EXACT),
    fwd: new Float64Array(MAXW),   // the wide fill, run out from each edge
    bak: new Float64Array(MAXW),
  }
}


export default class DeClicker {
  constructor(work) {
    this.work = work
    this.x    = new Float32Array(SIZE)   // input
    this.y    = new Float32Array(SIZE)   // repaired
    this.a    = new Float64Array(ORDER + 1)   // model, a[0] = 1
    this.R    = new Float64Array(ORDER + 1)   // its autocorrelation
    this.set(12, 7)
    this.look = this.want
    this.reset()
  }


  // `fill` is the shortest repair worth making, in samples -- see flag().  It
  // is the caller's because it is the one quantity here that is a duration and
  // not a count, and this class has no sample rate.
  set(threshDB, maxWid, fill = 1) {
    this.k      = 10 ** (threshDB / 20)
    this.maxWid = Math.max(1, Math.min(MAXW, maxWid | 0))
    this.fill   = Math.max(1, fill | 0)
    this.want   = lookFor(this.maxWid)
  }


  // What a residual has to beat to count as damage
  get limit() {return this.k * this.sig + FLOOR}


  reset() {
    this.x.fill(0)
    this.y.fill(0)
    this.a.fill(0)
    this.R.fill(0)
    this.a[0]   = this.R[0] = 1
    this.primed = false  // the lookahead is adopted on the first sample, not
    this.look   = this.want   // here, so a width set before playback costs no
    this.w      = this.look   // seam whatever the sample rate makes of it
    this.r      = 0
    this.fade   = 0      // samples left of a lookahead crossfade
    this.seam   = 0      // ...and where the old lookahead was reading
    this.sig    = 0      // the model's own residual floor
    this.hold   = 0
    this.fits   = 0      // detection waits for a model
    this.dry    = 0
    this.fixing = false
    this.nextFit = WIN
  }


  // One sample in, one repaired sample out, `look` samples behind it.  `dry` is
  // the input that came out with it and `fixing` whether it was replaced.
  process(sample) {
    const x = this.x, y = this.y

    // Nothing has been emitted yet, so the lookahead the caller wants can
    // simply be taken.  Without this the constructor's guess stood until the
    // first relook, and a rate where the default width is not the guess -- 96k,
    // where 0.15ms is 14 samples and not 7 -- crossfaded a seam at startup for
    // no reason.
    if (!this.primed) {
      this.primed = true
      this.look   = this.want
      this.w      = this.look
    }

    x[this.w++ & MASK] = sample
    if (this.want != this.look && !this.hold && !this.fade) this.relook()

    const r = this.r
    this.dry = x[r & MASK]

    // Across a seam the audio is passed, not repaired: the two sides are
    // different points in the stream and a repair spanning them would be
    // reasoning about a discontinuity of our own making.
    if (this.fade) {
      const t = 0.5 - 0.5 * Math.cos(Math.PI * (FADE - this.fade) / FADE)

      this.fade--
      this.fixing = false
      y[r & MASK] = this.dry
      this.r++

      return t * this.dry + (1 - t) * x[this.seam++ & MASK]
    }

    if (this.nextFit <= r) {
      this.fit()
      this.nextFit = r + HOP
    }

    // A repair has already written the samples it holds; a DECLINED run holds
    // just as many and has written none of them, so they still have to be
    // passed through.  Missing that put ring data from 2048 samples ago into
    // the output for the length of every transient.
    if (this.hold) {
      this.hold--
      if (!this.fixing) y[r & MASK] = this.dry

    } else {
      this.fixing = false
      const d = this.fits ? Math.abs(this.residual(r)) : 0

      if (this.limit < d) this.flag(r, d)
      else y[r & MASK] = this.dry
    }

    this.r++
    return y[r & MASK]
  }


  // The lookahead follows the width setting, so changing that setting moves
  // where the output is read from -- forward if it shrank, back if it grew.
  // Either way samples are skipped or repeated, so it is crossfaded over FADE
  // rather than jumped, and the history the model and the predictors read at
  // the new position is seeded from the input.
  //
  // The alternative was a lookahead fixed at the maximum, which every instance
  // would pay in latency whether it repairs 0.15ms of damage or 100ms.
  relook() {
    // `w` has been advanced for this sample and `r` has not, so the position
    // that reads `want` behind is one further back than it looks.  Off by one
    // here and the latency is want - 1 while lookFor() promises want: nothing
    // sounds wrong, every test that lines up against lookFor() silently
    // compares to the wrong sample, and a whole afternoon's measurements read
    // as catastrophic damage that was not there.
    const at = this.w - this.want - 1
    if (at < WIN) return          // not enough history at the new position yet

    this.seam = this.r
    this.r    = at
    this.look = this.want
    this.fade = FADE

    for (let i = at - WIN; i < at; i++) this.y[i & MASK] = this.x[i & MASK]
    this.nextFit = at
  }


  // Prediction error at `r`, from repaired predictors
  residual(r) {
    const y = this.y, a = this.a
    let d = this.x[r & MASK]

    for (let k = 1; k <= ORDER; k++) d += a[k] * y[(r - k) & MASK]

    return d
  }


  // Prediction error at `r` + i judged from the samples AFTER it, which the
  // lookahead holds and which are clean beyond the damage.  Same coefficients:
  // the optimal backward predictor of a stationary signal is its forward one.
  back(r, i) {
    const x = this.x, a = this.a
    let d = x[(r + i) & MASK]

    for (let k = 1; k <= ORDER; k++) d += a[k] * x[(r + i + k) & MASK]

    return Math.abs(d)
  }


  // The median absolute backward residual over the SCAN samples from `from`:
  // a robust estimate of what this stretch of signal leaves unpredicted.
  floor(from) {
    const x = this.x, a = this.a, mag = this.work.mag

    for (let i = 0; i < SCAN; i++) {
      const at = from + i
      let d = x[at & MASK]

      for (let k = 1; k <= ORDER; k++) d += a[k] * x[(at + k) & MASK]

      const v = Math.abs(d)
      let j = i
      for (; 0 < j && v < mag[j - 1]; j--) mag[j] = mag[j - 1]
      mag[j] = v
    }

    return mag[SCAN >> 1]
  }


  // How wide the damage is, and whether to touch it at all.
  //
  // The onset is found by BACKWARD prediction: each sample judged from the
  // samples AFTER it, which the lookahead holds and which are clean beyond the
  // damage.  Same coefficients -- the optimal backward predictor of a
  // stationary signal is its forward one.  Forward prediction cannot do this
  // job from raw input, because its predictors are the damaged samples
  // themselves: the residual stays hot for ORDER samples past the end of the
  // damage, so the run overstates the extent by the model's whole memory.
  // Measured, that put a one-sample click's extent at 24 and interpolated
  // straight across the waveform's steepest edge, for an error LARGER than the
  // click it was sent to remove.
  //
  // The onset is not the extent, though, and the rest is converged on rather
  // than measured -- see the growth loop below.
  //
  // This is also the second half of the detection: the cheap per-sample test
  // in process() only nominates, and `hit` -- the forward residual that
  // nominated it -- is confirmed here against a local floor before anything is
  // touched.  The confirmation weighs the FORWARD residual, not the backward
  // one at the same sample: at the leading edge of a silent gap the samples
  // ahead are themselves silent, so backward prediction expects nothing and
  // finds nothing wrong.  Forward and backward residuals of a stationary
  // signal share a variance, so one may be judged against the other's floor.
  flag(r, hit) {
    const y   = this.y
    const max = this.maxWid
    const end = max + WATCH

    // The floor to judge against is the LOCAL one, and it is taken from the
    // SCAN samples of HISTORY behind the candidate rather than the lookahead
    // ahead of it.  Ahead is where the damage is: for anything wider than the
    // window the whole window is damaged, the floor reads as high as the damage
    // itself, and nothing can ever clear it -- which is exactly why the width
    // knob used to stop at 32 samples.  Behind is clean by construction, since
    // whatever was there has already been through this.
    //
    // The cost of that is real and is the whole reason `width` matters: a
    // 100ms scratch and a 100ms cymbal crash look the SAME from the clean
    // ground in front of them, and no local statistic separates them.  So the
    // width cap is the transient guard.  Left small, anything broadband runs
    // past it and is declined; opened up, wide damage is repairable and a crash
    // is damage too.  That is a decision only the person listening can make.
    //
    // Reading behind is also FREE, which is what lets the window be long.  A
    // median over 64 samples of an impulsive residual swings with where in the
    // waveform's period it lands, and an under-estimate is not the harmless
    // direction: it inflates the measured extent until the repair is declined
    // for being too wide.  That cost a fifth of the narrow clicks, and a
    // window ahead can never be lengthened to fix it without buying the
    // latency to see that far.  SCAN samples of history cost nothing.
    //
    // The window stops ORDER short of the candidate so that these residuals,
    // which read ORDER samples forward, never see the damage they are
    // measuring the floor beneath.  It is re-taken on every nomination and not
    // cached: caching it for even FSTEP samples left a stale, too-high floor at
    // the onset of loud damage, which ended the extent walk early and repaired
    // a few samples INSIDE a scratch the width cap had already declined.  A
    // floor that lags is worse than a floor that costs.
    const local = 1.4826 * this.floor(r - SCAN - ORDER)
    const limit = this.k * local + FLOOR
    const cool  = 0.5 * limit

    // How far the ONSET goes: the last sample that still looks unpredictable,
    // walking out from the flagged one and giving up after GAP cool samples in
    // a row.  A click is an impulse ringing down, so its residual is hot at the
    // ring's peaks and cool between them -- GAP is what bridges those, and
    // stopping at the first cool sample instead read a 32-sample click as a
    // dozen 1-sample ones, each repaired against neighbours still holding the
    // rest of the click, for 6dB worse than leaving it alone.  It is also SHORT,
    // because material with an impulsive residual of its own has hot samples
    // scattered about: given ORDER samples of patience the run reached out to a
    // steep edge 20 away and turned a 1-sample repair into a wide guess.
    // The walk runs past `max` on purpose.  Stopping it at the cap reported
    // every over-wide run as exactly max + 1, so the decline below could only
    // stand down for max -- and the rest of the damage was still there when it
    // looked again, so it fired mid-click and repaired the remainder against
    // the part it had just refused.  That is where the negative numbers came
    // from: a 32-sample click came out 23dB WORSE than untouched.  Knowing the
    // true extent is what lets a decline step over the whole thing.
    // The residuals are computed as the walk reaches them, never up front.  A
    // cap of 100ms means `end` is 4832 samples, and precomputing that far on
    // every nomination -- including the ones about to be declined, and the
    // one-sample clicks that need five -- cost 20% of a core where 1% was
    // enough.  A wide walk still pays for itself: it happens once per damaged
    // region, and the region is that many samples long.
    let wid = 1, cools = 0

    for (let i = 1; i <= end; i++) {
      const v = this.back(r, i)

      if (cool < v) {wid = i + 1; cools = 0}
      else if (GAP <= ++cools) break
    }

    // Two ways to decline, and they must not stand down for the same length.
    //
    // Nothing is repaired that does not stand above its own neighbourhood.
    // That verdict stands down for GAP and no further: damage is contiguous, so
    // not-damage extends at least as far as the gap that defines contiguity,
    // and stopping there costs nothing measurable while saving two thirds of
    // the work through a transient.  Holding `max` instead cost most of the
    // detector at a low threshold -- the cheap test nominates a few percent of
    // clean samples, each nomination blinded the 96 that followed, and real
    // clicks landed in the shadow.
    if (hit < limit) {
      y[r & MASK] = this.dry
      this.hold   = GAP
      return
    }

    // Damage wider than the knob allows is another matter.  What runs on and on
    // is not a click but something no model can predict and this must not
    // touch.  That verdict covers the whole run, so stand down for it rather
    // than retrying on every sample.
    //
    // ...and for ORDER samples past it, which is the difference between passing
    // damage and passing it harmlessly.  Declining writes the run into `y`, and
    // `y` is what residual() predicts from, so for ORDER samples behind it the
    // forward residual is hot for a reason that has nothing to do with the
    // audio there.  The confirmation cannot save them either: the local floor
    // comes from the clean side, so every one of those samples was nominated,
    // confirmed, and repaired against predictors still holding the click.
    // Measured, two clicks 8 apart came out 2.9dB WORSE than untouched with 18
    // clean samples altered, against a class header promising damage this wide
    // is passed untouched.  Standing down until the run leaves the window costs
    // nothing and made the detector more sensitive, not less -- crackle went
    // from 29.3 to 38.7dB -- because those repairs were themselves damage.
    if (max < wid) {
      y[r & MASK] = this.dry
      this.hold   = wid - 1 + ORDER
      return
    }

    // The interpolation leans on the WATCH samples past the gap as known-good,
    // so they have to BE good.  Constrained to data that is itself still
    // damaged the repair comes out worse than the click it was sent to remove
    // -- measured, up to 20dB worse -- and a partial repair of damage this
    // cannot localize is the one outcome worth refusing outright.  It stands
    // down for ORDER past the run for the same reason the decline above does.
    let bad = 0
    for (let i = wid; i < wid + WATCH; i++) if (cool < this.back(r, i)) bad++

    if (HOTS <= bad) {
      y[r & MASK] = this.dry
      this.hold   = max - 1 + ORDER
      return
    }

    // What the walk measured is the ONSET, not the damage.  A real pop is a
    // resonance struck once and left to ring, and only its first samples are
    // unpredictable: the tail is a decaying sinusoid, which is exactly what an
    // AR model predicts well.  Backward prediction is blind to it twice over,
    // since it judges each sample from the quieter ones after it and so watches
    // the damage shrink away.  Measured on a 1ms pop, the walk reported 10
    // samples of 48; the fill was solved against a right-hand anchor still
    // holding the other 38 and joined smoothly onto it, leaving nothing for the
    // detector to nominate.  The pop came out untouched at every setting, which
    // is why clear pops survived this component entirely.
    //
    // The tail cannot be measured.  Four statistics were tried and every one of
    // them is blind: the backward walk above; free-run divergence from the
    // clean side (clean music parts from its own free-run within 4 samples);
    // the state of the fill once solved -- its far-edge residual, how far it
    // had to bend, the residual energy it is left with -- all of which read
    // CLEAN as soon as the gap covers the onset, because the fill bends into
    // the tail and music-plus-ring is a perfectly plausible AR signal; and a
    // forward walk on the raw input less the model's memory, which separates
    // nothing at any bar.  Nor does the onset predict the tail: a 1ms pop
    // ringing at 200Hz measures an onset of ONE sample, the same as a
    // single-sample click that wants a 3-sample fill and is 15dB worse for a
    // wide one.
    //
    // So the fill is given a floor instead, and `width` -- already the knob for
    // how much this is allowed to destroy -- is what turns it on.  Measured in
    // HF error (the sharpness that makes a click audible, not its energy)
    // against six kinds of damage, a floor of about 0.7ms is uniformly good: it
    // costs a single impulse 26dB it did not need, from -51dB to -25dB, both
    // far below audibility, and buys 16dB on a 1ms pop and 14dB on a low one.
    //
    // The floor stands down entirely rather than being clipped when `width` is
    // shorter than it.  Clipped, the default width turned every 3-sample repair
    // into a 7-sample one, which is all cost and no benefit: a quiet click is
    // 10dB less well removed by a fill wider than it needs, and the shipped
    // suite lost a third of the clicks it used to catch at -12dB.
    // It stands down for quiet damage as well.  A fill is a guess at the music,
    // and a wide one is a big guess: against a click only a few dB clear of the
    // confirmation bar the guess is the larger error of the two, and a 0.7ms
    // fill made a quiet click 14dB WORSE where a 3-sample fill had left it 2dB
    // better.  Loudness does not tell a ring from an impulse -- the two measure
    // the same -- but it does say whether a wide fill can afford to be wrong.
    const wide  = LOUD * limit < hit && this.fill <= max
    const w     = Math.min(max, Math.max(wid + PAD, wide ? this.fill : 0))

    this.repair(r, w)
    this.hold   = w - 1
    this.fixing = true
  }


  // Wide damage: run the model out from each edge and crossfade the two.
  //
  // Close enough to the exact solve to stand in for it, and cheap enough to
  // run: O(n * ORDER) and 0.3ms for 100ms of damage, against O(n * ORDER^2) and
  // 3.5ms, which is past a whole audio block's budget and would drop the block.
  //
  // "Close enough" is measured, and is not a match (test/declickref.js): the two
  // fills differ by around a tenth of the fill at every width.  What they agree
  // on to a fraction of a dB is the PEAK, which is what matters here -- no
  // overshoot and no step at either seam.  Neither is authoritative anyway,
  // because the interpolation matrix is ill-conditioned at every width: a 100x
  // change in the diagonal ridge moves the exact solution by about half the
  // fill.  For damage this wide the fill conceals rather than reconstructs, and
  // a tenth of a concealment is not worth 3.5ms.
  //
  // What a gap this wide gets is therefore a smooth hole rather than a
  // reconstruction, and that IS the useful answer: a scratch is gone, and what
  // replaces it fades out of the music and back into it instead of clicking.
  stretch(r, n) {
    const {fwd, bak} = this.work
    const a = this.a, x = this.x, y = this.y
    let lim = 0

    for (let k = 0; k < ORDER; k++)
      lim = Math.max(lim, Math.abs(y[(r - 1 - k) & MASK]),
        Math.abs(x[(r + n + k) & MASK]))
    lim *= 2      // a stable model decays, but never trust it to

    for (let i = 0; i < n; i++) {
      let v = 0
      for (let k = 1; k <= ORDER; k++) {
        const j = i - k
        v -= a[k] * (j < 0 ? y[(r + j) & MASK] : fwd[j])
      }
      fwd[i] = v
    }

    for (let i = n - 1; 0 <= i; i--) {
      let v = 0
      for (let k = 1; k <= ORDER; k++) {
        const j = i + k
        v -= a[k] * (n <= j ? x[(r + j) & MASK] : bak[j])
      }
      bak[i] = v
    }

    for (let i = 0; i < n; i++) {
      const t = 0.5 - 0.5 * Math.cos(Math.PI * (i + 1) / (n + 1))
      const v = (1 - t) * fwd[i] + t * bak[i]

      y[(r + i) & MASK] = Number.isFinite(v)
        ? Math.max(-lim, Math.min(lim, v)) : 0
    }
  }


  // LSAR: least-squares interpolation of `n` samples at `r` under the model.
  // A[i][j] = R[|i-j|], b from the known samples each side, both zero past the
  // model order -- so L is banded and stored by its band.
  repair(r, n) {
    if (EXACT < n) return this.stretch(r, n)

    const {L, b, u} = this.work
    const R = this.R, x = this.x, y = this.y
    const P = ORDER, W = ORDER + 1
    const d0 = R[0] * SOLVE + 1e-30

    for (let i = 0; i < n; i++) {
      let s = 0

      for (let k = 1; k <= P; k++) {
        if (i < k)      s += R[k] * y[(r + i - k) & MASK]
        if (n - i <= k) s += R[k] * x[(r + i + k) & MASK]
      }

      b[i] = -s
    }

    for (let i = 0; i < n; i++) {
      const lo = Math.max(0, i - P)

      for (let j = lo; j <= i; j++) {
        let s = i == j ? d0 : R[i - j]

        for (let k = lo; k < j; k++) s -= L[i * W + i - k] * L[j * W + j - k]

        if (i == j) L[i * W] = Math.sqrt(Math.max(s, 1e-30))
        else L[i * W + i - j] = s / L[j * W]
      }
    }

    for (let i = 0; i < n; i++) {          // L z = b
      let s = b[i]
      for (let k = Math.max(0, i - P); k < i; k++) s -= L[i * W + i - k] * u[k]
      u[i] = s / L[i * W]
    }

    for (let i = n - 1; 0 <= i; i--) {     // L' u = z, in place
      const hi = Math.min(n - 1, i + P)
      let s = u[i]
      for (let k = i + 1; k <= hi; k++) s -= L[k * W + k - i] * u[k]
      u[i] = s / L[i * W]
    }

    for (let i = 0; i < n; i++) {
      const at = (r + i) & MASK
      y[at] = Number.isFinite(u[i]) ? u[i] : x[at]
    }
  }


  // Fit the model to the last WIN samples of output, by the autocorrelation
  // method -- which is the one that always returns a minimum-phase model, and
  // so an interpolation matrix that is positive definite.
  //
  // The Hann window is not cosmetic.  Unwindowed, the truncation bias holds
  // the prediction gain of a steady tone to -28dB and, worse, makes `err`
  // over-report the residual floor by 20dB -- which is the detector's whole
  // sensitivity.  Raising the order does not help: measured, order 16 to 64
  // moves it under a dB.  The window does.
  fit() {
    const {seg, ac, tmp, win, pow} = this.work
    const y = this.y, a = this.a, R = this.R, r = this.r

    for (let i = 0; i < WIN; i++) seg[i] = y[(r - WIN + i) & MASK] * win[i]

    for (let m = 0; m <= ORDER; m++) {
      let s = 0
      for (let i = m; i < WIN; i++) s += seg[i] * seg[i - m]
      ac[m] = s
    }

    const ac0 = ac[0]               // ...before the ridge; the floor needs it
    ac[0] = ac[0] * RIDGE + 1e-12   // silence and pure tones stay solvable

    a.fill(0)
    a[0] = 1
    let err = ac[0]

    for (let m = 1; m <= ORDER; m++) {
      let acc = ac[m]
      for (let k = 1; k < m; k++) acc += a[k] * ac[m - k]

      const kc = -acc / err
      if (1 <= Math.abs(kc)) break     // rounding, on a degenerate window

      for (let k = 1; k < m; k++) tmp[k] = a[k] + kc * a[m - k]
      for (let k = 1; k < m; k++) a[k] = tmp[k]
      a[m] = kc

      err *= 1 - kc * kc
      if (err <= 1e-30) break
    }

    for (let m = 0; m <= ORDER; m++) {
      let s = 0
      for (let k = 0; k + m <= ORDER; k++) s += a[k] * a[k + m]
      R[m] = s
    }

    // The residual floor comes out of the fit itself, so no separate tracker is
    // needed -- and since the window is the REPAIRED output, a click cannot
    // raise the bar that catches the next one.  An envelope follower on the
    // residual was tried first and is the wrong instrument: to keep up with an
    // onset it has to be fast, and anything fast enough is raised by a click.
    //
    // Levinson's own `err` cannot be the floor, though, and using it cost up to
    // 11dB of sensitivity before that was measured.  It is the error against
    // the RIDGED autocorrelation, so the white-noise correction the
    // interpolation needs for its conditioning puts a floor of RIDGE - 1 on it
    // -- 1e-4 of the signal's energy, which is -40dB, and material predictable
    // past that reads as far noisier than it is.
    //
    // What `a` actually leaves is exact and costs ORDER adds: the energy of the
    // residual is the coefficients' autocorrelation against the signal's, and R
    // is already to hand.  `pow` then puts the windowed energy back on the
    // signal's own scale.
    let res = R[0] * ac0
    for (let m = 1; m <= ORDER; m++) res += 2 * R[m] * ac[m]

    this.sig = Math.sqrt(Math.max(res, 0) / (WIN * pow))
    this.fits++
  }
}
