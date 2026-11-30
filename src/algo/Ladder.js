// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {DENORM, SMOOTH, atRest, warp} from './SVF.js'
import {dbToLevel, f64Table} from './util.js'

// The top of the resonance travel, and the LINEAR oscillation threshold: four
// identical one-poles turn the phase all the way over at their own corner, so
// the loop inverts at a gain of exactly 4.  That is what `res` runs to, and not
// a coincidence of the mapping.
//
// It does not actually oscillate there, because the saturator takes the loop
// gain below 4 for any amplitude at all: measured, k = 4 rings for tens of
// seconds -- 1dB in 10s at 1kHz -- and builds up from nothing not at all.  The
// limit cycle starts a hair past it and its level is how far past: k = 4.05
// settles at 0.22, 4.2 at 0.45, 4.5 at 0.72, all of them exactly at the cutoff
// and all of them reached from silence, since the denormal dither is enough to
// seed one.  Raising this is therefore the whole of what it would take to make
// the filter an oscillator too.
export const K_MAX = 4

// WHAT IS TAKEN OUT of the cascade, as a weight on each of its five nodes --
// the input to the stages and the four stage outputs.
//
// Every stage is one more one-pole lowpass, so a weighted sum of the nodes is a
// polynomial in that one-pole's response, and `1 - lowpass` is a highpass.  The
// binomials are therefore a highpass of each order, and a lowpass is the bare
// tap it always was.  The Oberheim Xpander's trick, not Moog's, which is why
// the names here are shapes and not models.
//
// The FEEDBACK is taken from the fourth stage whatever is mixed, so the
// denominator is the same for all of them: one resonance, at `freq`, on
// whichever shape.  Two things fall out and both are exact -- a highpass sums
// to zero at DC, where every node has the same 1/(1+k), so the DC null
// survives the feedback AND the pole spread; and a band-pass is scaled to put
// its unresonant peak at unity, since 1/2 and 1/4 are what the mixes are worth
// there.
//
// It costs five multiplies a sample and no state at all -- the nodes are
// already in registers -- which is the cheapest thing in this file by an order
// of magnitude.
const SHAPES = {
  lp6:  [0, 1, 0, 0, 0],
  lp12: [0, 0, 1, 0, 0],
  lp18: [0, 0, 0, 1, 0],
  lp24: [0, 0, 0, 0, 1],
  hp6:  [1, -1, 0, 0, 0],
  hp12: [1, -2, 1, 0, 0],
  hp18: [1, -3, 3, -1, 0],
  hp24: [1, -4, 6, -4, 1],
  bp12: [0, 2, -2, 0, 0],
  bp24: [0, 0, 4, -8, 4],
}

export const LADDER_TYPES = Object.keys(SHAPES)

// ...and WHICH CIRCUIT it is taken out of.  A mode is the same four stages
// wired the same way, with a different saturator, its cutoffs spread a little
// and its thinning compensated -- orthogonal to the shape, which is why the
// two are separate ports.
//
// The levers, and what each one costs:
//
//  h       hardness of the input and feedback saturators.  The ceiling is 1/h
//          and the slope at the origin is 1 whatever h is -- see sat(), and
//          note that the slope is not a detail: a saturator that is not unity
//          there moves the small-signal response, the oscillation threshold,
//          and with them the drawn curve.
//  asym    how much harder those saturators are below zero.  Even harmonics,
//          and therefore DC, which is what `dc` is for.
//  stage   hardness of the saturator on the four STATES, 0 for none at all.
//          What makes a diode ladder compress inside the cascade rather than
//          only at the feedback tap.
//  spread  the stages' own cutoffs either side of `freq`, as a ratio.  Real
//          ladders have no four identical corners, and the spread is what
//          softens the resonant peak.
//  comp    how much of the 1/(1+k) thinning is compensated: 0 leaves the
//          Moog's, 1 restores unity at DC.  A 303's resonance sits on top of
//          its bass rather than eating it.
//  dc      the DC blocker's corner, Hz, 0 for none.
//
// `h`, `asym` and `stage` are invisible to the response; `spread`, `comp` and
// `dc` are the filter's own poles and zeros, so svfMag evaluates all three (see
// ladderMag -- ship one without the other and the curve draws a filter that is
// not running).
//
// Every entry through one function, so the seven share a hidden class and a
// read off the mode in the block setup is monomorphic.  Two object literals
// listing the same keys in a different order are two SHAPES to V8, and the
// difference reaches the audio thread.
//
// The derived half is here too: `plain` is the Moog exactly -- no saturation
// but the two it always had, one cutoff, no compensation -- and it runs a loop
// of its own, which is what keeps `norm` paying nothing for the rest.
const model = (h, asym, stage, spread, comp, dc) => ({
  h, asym, stage, spread, comp, dc,
  plain: h == 1 && asym == 1 && !stage && !spread && !comp && !dc,
  sp:    spread ? [0, 1, 2, 3].map(i => 1 + (i - 1.5) * spread) : null,
  hp:    h,
  hn:    h * asym,
  sgp:   stage,
  sgn:   stage * asym,
})

const MODES = {
  //          h   asym  stage  spread  comp  dc
  norm:  model(1.0, 1.0, 0.0, 0.00, 0.0, 0),
  acid:  model(1.0, 1.6, 0.6, 0.04, 0.9, 5),
  ems:   model(1.6, 1.3, 1.0, 0.10, 0.3, 5),
  dirty: model(1.2, 1.3, 0.8, 0.02, 0.0, 5),
}

export const LADDER_MODES = Object.keys(MODES)

// Tolerant, for a view: a project saved by a newer build may name a shape or a
// mode this one has never heard of, and a curve that throws takes the whole
// face down with it.  A view asks for both, and asking at all is how svfMag
// tells a ladder from an SVF (see bandParams).
export const ladderMix = type => SHAPES[type] ?? SHAPES.lp24
export const ladderMode = mode => MODES[mode] ?? MODES.norm


// ...and strict, for the DSP: running the wrong shape or the wrong circuit
// silently is worse than stopping
export function ladderType(type, mode) {
  const mix = SHAPES[type]
  const m   = MODES[mode]
  if (!mix) throw TypeError(`Invalid ladder type ${type}`)
  if (!m) throw TypeError(`Invalid ladder mode ${mode}`)
  return [mix, m]
}


// tanh from a table.  Odd, so half of it is enough, and saturating at 8 where
// tanh is 1 to within 2.3e-7 -- under what the f32 output keeps, so the clamp
// is not a corner.  Interpolation error is 1.4e-6.
//
// There are two of these per sample per channel, so they are the cost centre:
// Math.tanh (11.4ns a call, against 3.0ns for this) makes the whole filter
// 2.2x -- 75.0ns a sample pair rather than 33.9.  `LUT` is not used because its
// `|| s0` guard flattens the segment before any table entry that is exactly
// zero, which for tanh is the origin.
const TANH_TOP = 8
const TANH_N   = 2048
const TANH_K   = TANH_N / TANH_TOP
const TANH     = f64Table(Math.tanh, TANH_TOP, TANH_N)

const tanh = x => {
  const a = x < 0 ? -x : x
  if (TANH_TOP <= a) return x < 0 ? -1 : 1
  const p = a * TANH_K
  const i = p | 0
  const v = TANH[i] + (TANH[i + 1] - TANH[i]) * (p - i)
  return x < 0 ? -v : v
}


// Every saturator in every mode, from that one table: tanh(h*x)/h, whose
// slope at the origin is 1 for any h at all and whose ceiling is 1/h.  So `h`
// is how EARLY it limits and never what it does to small signals -- which is
// the property the drawn curve rests on, and the reason a hand-shaped table per
// mode is not what these are.
//
// `hn` below zero and `hp` above makes it asymmetric while leaving value and
// slope continuous at the origin; what differs there is the third derivative,
// which is where the even harmonics come from.  The inverses are passed in
// because this runs up to six times a sample and a divide is not free.
//
// The hardness is SELECTED and the table read once, rather than a call in each
// arm of the sign test.  Written the obvious way it is two call sites and a
// branch on the sign of a signal, which is a coin toss to predict: measured,
// that alone cost 35ns a sample pair -- as much again as the four table reads
// it wraps.
const sat = (x, hp, hpi, hn, hni) => {
  const h = x < 0 ? hn : hp
  const i = x < 0 ? hni : hpi
  return tanh(h * x) * i
}


// One TPT integrator's coefficient: the cutoff warped, then resolved into the
// G a one-pole lowpass runs at, y = G*x + (1-G)*s
const poleG = (f, rate) => {
  const g = warp(f, rate)
  return g / (1 + g)
}


export const clampK = k => Math.min(K_MAX, Math.max(0, k))


// Block scratch, shared by every instance: the audio thread runs one process()
// at a time and none of this outlives the call.  One coefficient layout for
// both sample loops -- the plain one reads five of the nine and ignores the
// rest, which is cheaper than two layouts to keep straight.
const NC = 9                               // G1 G2 G3 G4 P k iden drive comp
const GB = new Float64Array(_BLOCK_ * 4)   // the four stages' G per sample
const KB = new Float64Array(_BLOCK_)       // smoothed res, which IS k
const DB = new Float64Array(_BLOCK_)       // drive, as a level
const CF = new Float64Array(_BLOCK_ * NC)  // the coefficient set per sample


// The stages' G into GB at `o`: ONE entry where they share a cutoff, four where
// a model spreads them -- tan is not linear, so a ratio on the frequency is not
// a ratio on the coefficient and each one is warped for itself.  A model's
// spread decides the stride here and in coefs both, so a mode with no spread
// still writes one number a sample.
const stageG = (f, rate, sp, o) => {
  if (!sp) GB[o] = poleG(f, rate)
  else for (let j = 0; j < 4; j++) GB[o + j] = poleG(f * sp[j], rate)
}


// Moog ladder: four one-pole TPT stages in series with the fourth stage's
// output fed back to the input through a gain `k`, and a tanh on the input and
// on the feedback.  The integrators are SVF's, so the two filters agree about
// what a cutoff is.
//
// The feedback carries NO delay.  A naive ladder puts one there and detunes its
// own resonance as the cutoff rises, which is why so many go sour near Nyquist;
// the loop has a closed form instead.  Expanding the cascade on an input u
// gives y4 = G^4*u + S, where the whole state contribution is
//
//   S = (1-G) * (G^3*s1 + G^2*s2 + G*s3 + s4)
//
// so substituting u = x - k*y4 and solving leaves
//
//   y4 = (G^4*x + S) / (1 + k*G^4)
//
// That is the only arithmetic here beyond four plain one-poles, and it makes
// the filter the bilinear image of the analog ladder rather than an
// approximation of it -- which is what lets the drawn response be exact.
//
// It generalises to four DIFFERENT cutoffs, which is what a mode with a pole
// spread runs: P = G1*G2*G3*G4 takes G^4's place and S nests instead of
// factoring, and nothing else about the loop changes.
//
// The SATURATED loop is not solved, only approximated: `y4` above is the linear
// answer and the tanh is applied to it, rather than a nonlinear solve per
// sample.  A deliberate trade, and a stable one, since the saturator is
// contractive.  The four stages then run forward on the feedback that produces,
// and it is that pass the states and every one of the mixed nodes come from.
//
// A mode that compresses INSIDE the cascade -- a diode ladder -- saturates the
// four STATES rather than the forward path, for the same reason: the states are
// known at the top of the sample, so the solve stays closed form, where a tanh
// in the forward path would invalidate the expansion behind it.  Physically it
// is the stored energy saturating, which is roughly what a transistor across
// each stage capacitor does.  The state UPDATE is untouched, s' = 2y - s, and
// that is what keeps the states decaying to zero: sat is compressive, so
// (1-G)*sat(s) < s for every s > 0 and silence has no other fixed point.
//
// A ladder loses low-frequency gain as k rises -- 1/(1+k), the classic Moog
// thinning -- and on the Moog that is left exactly as it falls out.  `trim`
// sits outside as a level (see algo/gainStage.js), as it does on FilterSVF, and
// `comp` is NOT a substitute for it: compensation is inside the loop, so
// modulating `res` moves it and a level outside cannot.
//
// Costs, in % of a core a voice, settled and with all three ports modulated:
// `norm` 0.165 and 0.298, a mode 0.365 and 0.61, against 0.096 and 0.164 for
// an lp24 on the SVF.  Which is what the block-constant coefficient set is for
// -- half the work of a modulated one is parameters rather than signal -- and
// what the two sample loops are for: `norm` pays nothing for the four state
// saturators it does not have.  The shape is free either way -- five multiplies
// on nodes already in registers, and hp24 measures what lp24 does.
//
// Measured with both loops live in the process.  `norm` alone is 0.242 rather
// than 0.298 modulated: the shared helpers inline less well once a model is
// running beside them, which is a real cost of a patch that holds both and not
// a measurement artefact.
export default class Ladder {
  constructor() {
    this.st    = new Float64Array(_CHS_ * 4)   // the four states, per channel
    this.blk   = new Float64Array(_CHS_ * 2)   // the DC blocker's, where there
    this.first = true                          // is one
  }


  // `constIn` says which of the caller's freq/res/drive hold one value for the
  // whole block, per port -- which, with the smoother at its fixed point, is
  // what lets the coefficient set be built once instead of 128 times.  See
  // SVF.atRest.
  process(input, output, mix, m, fA, rA, dA, rate, constIn) {
    if (this.first) {
      this.first = false
      this.freq  = fA[0]
      this.res   = rA[0]
      this.drive = dA[0]
    }

    const sm    = 1 - Math.exp(-1 / (rate * SMOOTH))
    const restF = constIn.freq  && atRest(this.freq, fA[0], sm)
    const restR = constIn.res   && atRest(this.res, rA[0], sm, 0)
    const restD = constIn.drive && atRest(this.drive, dA[0], sm)

    // A loop each, because the three settle separately: a swept cutoff over an
    // untouched resonance still decides k once.  A settled parameter fills
    // index 0 alone and the coefficients read it at a stride of zero.
    if (restF) stageG(this.freq, rate, m.sp, 0)
    else {
      const gS = m.sp ? 4 : 1
      let f = this.freq

      for (let i = 0; i < _BLOCK_; i++) {
        f += (fA[i] - f) * sm
        stageG(f, rate, m.sp, i * gS)
      }

      this.freq = f
    }

    // k is held to the port's own range, and modulation reaches either side of
    // it.  Past K_MAX the saturator still holds the loop, but below zero the
    // feedback ADDS, and at k = -1 the DC gain 1/(1+k) divides by zero.  The
    // floor is also what `atRest` is given, or a port left below it would never
    // settle (see SVF.process).
    if (restR) KB[0] = clampK(this.res)
    else {
      let r = this.res

      for (let i = 0; i < _BLOCK_; i++) {
        r = clampK(r + (rA[i] - r) * sm)
        KB[i] = r
      }

      this.res = r
    }

    // Smoothed in dB and converted per sample, which is where every other gain
    // in the patch is smoothed (see algo/gainStage.js): the two agree, and a
    // drive knob dragged across its travel glides rather than stepping.
    if (restD) DB[0] = dbToLevel(this.drive)
    else {
      let d = this.drive

      for (let i = 0; i < _BLOCK_; i++) {
        d += (dA[i] - d) * sm
        DB[i] = dbToLevel(d)
      }

      this.drive = d
    }

    this.coefs(m, restF, restR, restD)
    const once = restF && restR && restD
    if (m.plain) this.run(input, output, mix, once)
    else this.runModel(input, output, mix, m, once, rate)
  }


  // The coefficient set per sample: one when all three have settled and 128
  // otherwise, each parameter read at its own stride.  The pole product and the
  // reciprocal of the loop denominator are here rather than in the sample loop
  // because they follow the parameters and not the signal -- everything the
  // loop needs beyond the four G's themselves.
  coefs(m, restF, restR, restD) {
    const sp = m.sp
    const cp = m.comp                     // a property read, out of the loop
    const fS = restF ? 0 : (sp ? 4 : 1)
    const rS = restR ? 0 : 1
    const dS = restD ? 0 : 1
    const n  = restF && restR && restD ? 1 : _BLOCK_

    for (let i = 0; i < n; i++) {
      const g   = i * fS
      const G1  = GB[g]
      const G2  = sp ? GB[g + 1] : G1
      const G3  = sp ? GB[g + 2] : G1
      const G4  = sp ? GB[g + 3] : G1
      const k   = KB[i * rS]
      const P   = G1 * G2 * G3 * G4
      const o   = i * NC
      CF[o]     = G1
      CF[o + 1] = G2
      CF[o + 2] = G3
      CF[o + 3] = G4
      CF[o + 4] = P
      CF[o + 5] = k
      CF[o + 6] = 1 / (1 + k * P)
      CF[o + 7] = DB[i * dS]
      CF[o + 8] = 1 + cp * k
    }
  }


  // The block, per channel.  One pass per SAMPLE rather than SVF's pass per
  // stage: the feedback couples the four states, so they have to advance
  // together -- which is also why they live in registers here and are stored
  // once per channel.
  //
  // The Moog's loop, and the four stages share one G.  runModel is this with
  // every mode's levers in it; the two are kept apart because `norm` would
  // otherwise pay for the four state saturators it does not have -- 0.165% of
  // a core a voice against 0.365%, measured.
  run(input, output, mix, once) {
    const c0 = mix[0], c1 = mix[1], c2 = mix[2], c3 = mix[3], c4 = mix[4]

    for (let ch = 0; ch < _CHS_; ch++) {
      const src = input[ch]
      const dst = output[ch]
      const o   = ch * 4
      let s1 = this.st[o]
      let s2 = this.st[o + 1]
      let s3 = this.st[o + 2]
      let s4 = this.st[o + 3]

      for (let i = 0; i < _BLOCK_; i++) {
        const c    = once ? 0 : i * NC
        const G    = CF[c]
        const oneG = 1 - G
        const k    = CF[c + 5]
        const x    = tanh(src[i] * CF[c + 7]) + ((i & 1) ? DENORM : -DENORM)

        // The loop, solved: y4 before the stages have run.  S by Horner, so G
        // is the only power of it needed here
        const S  = oneG * (((G * s1 + s2) * G + s3) * G + s4)
        const fb = (CF[c + 4] * x + S) * CF[c + 6]
        const u  = x - k * tanh(fb)

        // ...and the stages forward on the feedback it made.  s' = 2y - s,
        // since the integrator's v is y - s
        const y1 = G * u + oneG * s1
        s1 = 2 * y1 - s1
        const y2 = G * y1 + oneG * s2
        s2 = 2 * y2 - s2
        const y3 = G * y2 + oneG * s3
        s3 = 2 * y3 - s3
        const y4 = G * y3 + oneG * s4
        s4 = 2 * y4 - s4

        // ...and what comes out is a weighted sum of the five nodes: one of
        // them alone for a lowpass, a binomial for the rest (see SHAPES)
        dst[i] = c0 * u + c1 * y1 + c2 * y2 + c3 * y3 + c4 * y4
      }

      this.st[o]     = s1
      this.st[o + 1] = s2
      this.st[o + 2] = s3
      this.st[o + 3] = s4
    }
  }


  // ...and the same loop with the mode's levers in it: four cutoffs rather
  // than one, the states saturated as well as the input and the feedback, the
  // thinning compensated, and a DC blocker on the mix for the asymmetry to
  // land in.  Every one of them is off at its zero, so this reduces to `run`
  // exactly -- which is what makes it safe to measure the two against each
  // other (see test/moog.js).
  runModel(input, output, mix, m, once, rate) {
    const c0 = mix[0], c1 = mix[1], c2 = mix[2], c3 = mix[3], c4 = mix[4]
    const hp  = m.hp, hpi = 1 / m.hp
    const hn  = m.hn, hni = 1 / m.hn
    const stp = m.sgp, sti = m.sgp ? 1 / m.sgp : 0
    const stn = m.sgn, stni = m.sgn ? 1 / m.sgn : 0

    // The blocker's pole.  Its magnitude is in the drawn curve, since a zero at
    // DC is as much the filter's as its poles are (see svfMag.ladderMag)
    const R = m.dc ? 1 - 2 * Math.PI * m.dc / rate : 0

    for (let ch = 0; ch < _CHS_; ch++) {
      const src = input[ch]
      const dst = output[ch]
      const o   = ch * 4
      const b   = ch * 2
      let s1 = this.st[o]
      let s2 = this.st[o + 1]
      let s3 = this.st[o + 2]
      let s4 = this.st[o + 3]
      let bx = this.blk[b]
      let by = this.blk[b + 1]

      for (let i = 0; i < _BLOCK_; i++) {
        const c  = once ? 0 : i * NC
        const G1 = CF[c]
        const G2 = CF[c + 1]
        const G3 = CF[c + 2]
        const G4 = CF[c + 3]
        const k  = CF[c + 5]
        const x  = sat(src[i] * CF[c + 7], hp, hpi, hn, hni) +
          ((i & 1) ? DENORM : -DENORM)

        // The states as the cascade will read them, saturated once, at the top
        // of the sample -- which is what keeps the solve below closed form
        const t1 = stp ? sat(s1, stp, sti, stn, stni) : s1
        const t2 = stp ? sat(s2, stp, sti, stn, stni) : s2
        const t3 = stp ? sat(s3, stp, sti, stn, stni) : s3
        const t4 = stp ? sat(s4, stp, sti, stn, stni) : s4

        // The loop, solved.  S nests rather than factors, since the four G's
        // need not agree; compensation is inside it, so it scales `x` here and
        // not the output
        const S  = (1 - G4) * t4 + G4 * ((1 - G3) * t3 +
          G3 * ((1 - G2) * t2 + G2 * (1 - G1) * t1))
        const xc = x * CF[c + 8]
        const fb = (CF[c + 4] * xc + S) * CF[c + 6]
        const u  = xc - k * sat(fb, hp, hpi, hn, hni)

        const y1 = G1 * u + (1 - G1) * t1
        s1 = 2 * y1 - s1
        const y2 = G2 * y1 + (1 - G2) * t2
        s2 = 2 * y2 - s2
        const y3 = G3 * y2 + (1 - G3) * t3
        s3 = 2 * y3 - s3
        const y4 = G4 * y3 + (1 - G4) * t4
        s4 = 2 * y4 - s4

        const y = c0 * u + c1 * y1 + c2 * y2 + c3 * y3 + c4 * y4

        if (R) {
          by = y - bx + R * by
          bx = y
          dst[i] = by

        } else dst[i] = y
      }

      this.st[o]     = s1
      this.st[o + 1] = s2
      this.st[o + 2] = s3
      this.st[o + 3] = s4
      this.blk[b]     = bx
      this.blk[b + 1] = by
    }
  }
}
