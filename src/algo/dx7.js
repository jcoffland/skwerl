// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The DX7's arithmetic, after msfa -- the engine Dexed plays (Apache-2.0,
// Copyright 2012 Google Inc., 2017 Pascal Gauthier).  The units are msfa's own,
// integers where it has integers, so a line here can be held against the line
// it came from:
//
//  - a LEVEL is log2 amplitude in Q24: 1 << 24 is one doubling, and an EG's
//    level becomes a gain as 2^(level / 2^24 - 14);
//  - an OUTLEVEL is in microsteps, 256 to a doubling (~0.0235dB);
//  - a PITCH is log2 Hz, in octaves (msfa's Q24 divided out).
//
// Everything here ticks once per N samples, as msfa does.  Where msfa scales a
// count to the sample rate the wrong way round, it is noted at the spot.

import {CURVES, WAVES} from './SyxFile.js'

export const N = 64

// Per algorithm, per operator from OP6 down to OP1: the bus it reads (bits 4-5,
// 0 none), the bus it writes (bits 0-1, 0 the output), whether it adds to what
// is there (bit 2), and feedback in (bit 6) and out (bit 7).  msfa runs
// feedback on the operator that takes it in, from its own output -- in
// algorithms 4 and 6 as well, where the DX7 loops it through two or three.
export const ALGORITHMS = [
  [0xc1, 0x11, 0x11, 0x14, 0x01, 0x14], [0x01, 0x11, 0x11, 0x14, 0xc1, 0x14],
  [0xc1, 0x11, 0x14, 0x01, 0x11, 0x14], [0xc1, 0x11, 0x94, 0x01, 0x11, 0x14],
  [0xc1, 0x14, 0x01, 0x14, 0x01, 0x14], [0xc1, 0x94, 0x01, 0x14, 0x01, 0x14],
  [0xc1, 0x11, 0x05, 0x14, 0x01, 0x14], [0x01, 0x11, 0xc5, 0x14, 0x01, 0x14],
  [0x01, 0x11, 0x05, 0x14, 0xc1, 0x14], [0x01, 0x05, 0x14, 0xc1, 0x11, 0x14],
  [0xc1, 0x05, 0x14, 0x01, 0x11, 0x14], [0x01, 0x05, 0x05, 0x14, 0xc1, 0x14],
  [0xc1, 0x05, 0x05, 0x14, 0x01, 0x14], [0xc1, 0x05, 0x11, 0x14, 0x01, 0x14],
  [0x01, 0x05, 0x11, 0x14, 0xc1, 0x14], [0xc1, 0x11, 0x02, 0x25, 0x05, 0x14],
  [0x01, 0x11, 0x02, 0x25, 0xc5, 0x14], [0x01, 0x11, 0x11, 0xc5, 0x05, 0x14],
  [0xc1, 0x14, 0x14, 0x01, 0x11, 0x14], [0x01, 0x05, 0x14, 0xc1, 0x14, 0x14],
  [0x01, 0x14, 0x14, 0xc1, 0x14, 0x14], [0xc1, 0x14, 0x14, 0x14, 0x01, 0x14],
  [0xc1, 0x14, 0x14, 0x01, 0x14, 0x04], [0xc1, 0x14, 0x14, 0x14, 0x04, 0x04],
  [0xc1, 0x14, 0x14, 0x04, 0x04, 0x04], [0xc1, 0x05, 0x14, 0x01, 0x14, 0x04],
  [0x01, 0x05, 0x14, 0xc1, 0x14, 0x04], [0x04, 0xc1, 0x11, 0x14, 0x01, 0x14],
  [0xc1, 0x14, 0x01, 0x14, 0x04, 0x04], [0x04, 0xc1, 0x11, 0x14, 0x04, 0x04],
  [0xc1, 0x14, 0x04, 0x04, 0x04, 0x04], [0xc4, 0x04, 0x04, 0x04, 0x04, 0x04],
]

export const OUT_ADD = 4, FB_IN = 0x40

// Whether document operator `op` (0 is OP1) is a carrier in an algorithm 1..32
export const isCarrier = (algorithm, op) =>
  !!(ALGORITHMS[algorithm - 1][5 - op] & OUT_ADD)


// ---- Levels -----------------------------------------------------------------

const LEVEL_LUT = [0, 5, 9, 13, 17, 20, 23, 25, 27, 29, 31, 33, 35, 37, 39, 41,
  42, 43, 45, 46]

// A 0..99 level onto the DX7's 0..127 log scale
export const scaleOut = l => 20 <= l ? 28 + l : LEVEL_LUT[l]

const VELOCITY = [0, 70, 86, 97, 106, 114, 121, 126, 132, 138, 142, 148, 152,
  156, 160, 163, 166, 170, 173, 174, 178, 181, 184, 186, 189, 190, 194, 196,
  198, 200, 202, 205, 206, 209, 211, 214, 216, 218, 220, 222, 224, 225, 227,
  229, 230, 232, 233, 235, 237, 238, 240, 241, 242, 243, 244, 246, 246, 248,
  249, 250, 251, 252, 253, 254]

// Microsteps a MIDI velocity adds at a sensitivity of 0..7: nothing at ~100,
// so most of the range takes level away
export function scaleVelocity(vel, sens) {
  const v = VELOCITY[Math.max(0, Math.min(127, vel)) >> 1] - 239
  return (sens * v + 7 >> 3) << 4
}

// qrate units a key adds to every rate, at a rate scaling of 0..7
export const scaleRate = (key, sens) =>
  sens * Math.min(31, Math.max(0, Math.floor(key / 3) - 7)) >> 3

const EXP_SCALE = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 14, 16, 19, 23, 27, 33,
  39, 47, 56, 66, 80, 94, 110, 126, 142, 158, 174, 190, 206, 222, 238, 250]

function scaleCurve(group, depth, curve) {
  const c = CURVES.indexOf(curve)
  const s = !c || c == 3 ? group * depth * 329 >> 12 :
    EXP_SCALE[Math.min(group, EXP_SCALE.length - 1)] * depth * 329 >> 15
  return c < 2 ? -s : s
}

// Keyboard level scaling: 0..127 units added to an operator's output level by
// how far a key is from the break point.  Break point 0 is A-1, 39 is C3.
export function scaleLevel(key, {break: bp, left, right}) {
  const off = key - bp - 17
  const {depth, curve} = 0 <= off ? right : left
  const group = Math.trunc((0 <= off ? off + 1 : 1 - off) / 3)
  return scaleCurve(group, depth, curve)
}


// ---- Pitch ------------------------------------------------------------------

const LOG2_10 = Math.log2(10)

// An operator's pitch in octaves: absolute where it is fixed, else from `key`,
// the log2 Hz of the note it plays
export function opPitch({fixed, coarse, fine, detune}, key) {
  if (fixed) return ((coarse & 3) * 100 + fine) * LOG2_10 / 100 +
    (0 < detune ? 13457 * detune / (1 << 24) : 0)

  // Detune in cents that widen toward the bass, as measured off a DX7
  const d = 0.0209 * Math.exp(-0.396 * key) / 7 * key * detune
  return key + d + (coarse ? Math.log2(coarse) : -1) +
    Math.log2(1 + 0.01 * fine)
}


// ---- Envelopes --------------------------------------------------------------

// How long an EG stays put on a segment that does not move, in samples at
// 44.1kHz, by rate: msfa measured it off a pair of TF1s up to rate 76
const STATICS = [1764000, 1764000, 1411200, 1411200, 1190700, 1014300, 992250,
  882000, 705600, 705600, 584325, 507150, 502740, 441000, 418950, 352800,
  308700, 286650, 253575, 220500, 220500, 176400, 145530, 145530, 125685,
  110250, 110250, 88200, 88200, 74970, 61740, 61740, 55125, 48510, 44100,
  37485, 31311, 30870, 27562, 27562, 22050, 18522, 17640, 15435, 14112, 13230,
  11025, 9261, 9261, 7717, 6615, 6615, 5512, 5512, 4410, 3969, 3969, 3439,
  2866, 2690, 2249, 1984, 1896, 1808, 1411, 1367, 1234, 1146, 926, 837, 837,
  705, 573, 573, 529, 441, 441]


// An operator's EG.  Four rates and levels in DX7 units, the output level in
// microsteps, rate scaling in qrate units; `level` is a Q24 log level.
export class Env {
  constructor(rate) {
    this.srMul  = 44100 / rate
    this.rate   = rate
    this.level  = 0
    this.ix     = 4
    this.down   = false
    this.static = 0
  }


  init(rates, levels, outlevel, rateScaling) {
    this.rates       = rates
    this.levels      = levels
    this.outlevel    = outlevel
    this.rateScaling = rateScaling
    this.level       = 0
    this.down        = true
    this.advance(0)
  }


  // An EG still moving, or holding a release level above nothing
  get active() {return this.ix < 4 || 0 < this.levels?.[3]}


  tick() {
    if (this.static) {
      this.static -= N
      if (this.static <= 0) {
        this.static = 0
        this.advance(this.ix + 1)
      }
    }

    if (this.static || !(this.ix < 3 || this.ix < 4 && !this.down))
      return this.level

    if (this.rising) {
      // A rise starts from well above silence, and slows as it nears the top
      // in steps of a doubling: the DX7's attack, which is not exponential
      const jump = 1716 << 16
      if (this.level < jump) this.level = jump
      this.level += Math.floor(((17 << 24) - this.level) / (1 << 24)) * this.inc

      if (this.target <= this.level) {
        this.level = this.target
        this.advance(this.ix + 1)
      }

    } else {
      this.level -= this.inc

      if (this.level <= this.target) {
        this.level = this.target
        this.advance(this.ix + 1)
      }
    }

    return this.level
  }


  keydown(down) {
    if (this.down == down) return
    this.down = down
    this.advance(down ? 0 : 3)
  }


  advance(ix) {
    this.ix = ix
    if (3 < ix) return

    const l    = this.levels[ix]
    const want = ((scaleOut(l) >> 1) << 6) + this.outlevel - 4256
    this.target = Math.max(16, want) * (1 << 16)
    this.rising = this.level < this.target

    const r     = this.rates[ix]
    const qrate = Math.min(63, (r * 41 >> 6) + this.rateScaling)

    // msfa scales this count by 44100/rate, which shortens it at higher rates;
    // a count of samples at 44.1kHz wants rate/44100
    this.static = 0
    if (this.target == this.level || !ix && !l) {
      const sr = Math.min(99, r + this.rateScaling)
      let n = sr < 77 ? STATICS[sr] : 20 * (99 - sr)
      if (sr < 77 && !ix && !l) n /= 20      // an attack holds for less
      this.static = Math.floor(n * this.rate / 44100)
    }

    const inc = (4 + (qrate & 3)) << 2 + Math.log2(N) + (qrate >> 2)
    this.inc  = Math.floor(inc * this.srMul)
  }
}


const PITCH_RATE = [1, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11,
  11, 12, 12, 13, 13, 14, 14, 15, 16, 16, 17, 18, 18, 19, 20, 21, 22, 23, 24,
  25, 26, 27, 28, 30, 31, 33, 34, 36, 37, 38, 39, 41, 42, 44, 46, 47, 49, 51,
  53, 54, 56, 58, 60, 62, 64, 66, 68, 70, 72, 74, 76, 79, 82, 85, 88, 91, 94,
  98, 102, 106, 110, 115, 120, 125, 130, 135, 141, 147, 153, 159, 165, 171,
  178, 185, 193, 202, 211, 232, 243, 254, 255]

// Pitch EG levels in 1/32 octave, so 50 is none and the ends are 4 octaves
const PITCH_LEVEL = [-128, -116, -104, -95, -85, -76, -68, -61, -56, -52, -49,
  -46, -43, -41, -39, -37, -35, -33, -32, -31, -30, -29, -28, -27, -26, -25,
  -24, -23, -22, -21, -20, -19, -18, -17, -16, -15, -14, -13, -12, -11, -10, -9,
  -8, -7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13,
  14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32,
  33, 34, 35, 38, 40, 43, 46, 49, 53, 58, 65, 73, 82, 92, 103, 115, 127]


// The pitch EG: linear in octaves, rates in real time.  `tick` returns octaves.
export class PitchEnv {
  constructor(rate) {
    this.unit = Math.floor(N * (1 << 24) / (21.3 * rate) + 0.5)
    this.level = 0
    this.ix    = 4
  }


  set({rates, levels}) {
    this.rates  = rates
    this.levels = levels
    this.level  = PITCH_LEVEL[levels[3]] << 19
    this.down   = true
    this.advance(0)
  }


  tick() {
    if (this.ix < 3 || this.ix < 4 && !this.down) {
      this.level += this.rising ? this.inc : -this.inc

      if (this.rising ? this.target <= this.level : this.level <= this.target) {
        this.level = this.target
        this.advance(this.ix + 1)
      }
    }

    return this.level / (1 << 24)
  }


  keydown(down) {
    if (this.down == down) return
    this.down = down
    this.advance(down ? 0 : 3)
  }


  advance(ix) {
    this.ix = ix
    if (3 < ix) return
    this.target = PITCH_LEVEL[this.levels[ix]] << 19
    this.rising = this.level < this.target
    this.inc    = PITCH_RATE[this.rates[ix]] * this.unit
  }
}


// ---- LFO --------------------------------------------------------------------

// Hz by speed 0..99, before msfa's 1.033 (its phase counts 4437500000 a cycle
// where 2^32 would be one)
const LFO_HZ = [0.062541, 0.125031, 0.312393, 0.437120, 0.624610, 0.750694,
  0.936330, 1.125302, 1.249609, 1.436782, 1.560915, 1.752081, 1.875117,
  2.062494, 2.247191, 2.374451, 2.560492, 2.686728, 2.873976, 2.998950,
  3.188013, 3.369840, 3.500175, 3.682224, 3.812065, 4.000800, 4.186202,
  4.310716, 4.501260, 4.623209, 4.814636, 4.930480, 5.121901, 5.315191,
  5.434783, 5.617346, 5.750431, 5.946717, 6.062811, 6.248438, 6.431695,
  6.564264, 6.749460, 6.868132, 7.052186, 7.250580, 7.375719, 7.556294,
  7.687577, 7.877738, 7.993605, 8.181967, 8.372405, 8.504848, 8.685079,
  8.810573, 8.986341, 9.122423, 9.300595, 9.500285, 9.607994, 9.798158,
  9.950249, 10.117361, 11.251125, 11.384335, 12.562814, 13.676149, 13.904338,
  15.092062, 16.366612, 16.638935, 17.869907, 19.193858, 19.425019, 20.833333,
  21.034918, 22.502250, 24.003841, 24.260068, 25.746653, 27.173913, 27.578599,
  29.052876, 30.693677, 31.191516, 32.658393, 34.317090, 34.674064, 36.416606,
  38.197097, 38.550501, 40.387722, 40.749796, 42.625746, 44.326241, 44.883303,
  46.772685, 48.590865, 49.261084]

// An LFO speed in Hz, and a pitch EG level in octaves: what a view shows
export const lfoHz = speed => LFO_HZ[speed] * 4437500000 / 2 ** 32
export const pitchOctaves = level => PITCH_LEVEL[level] / 32

export const PITCH_SENS = [0, 10, 20, 33, 55, 92, 153, 255].map(v => v / 256)
export const AMP_SENS   =
  [0, 4342338, 7171437, 16777216].map(v => v / (1 << 24))

// A 0..99 depth as msfa scales it, to 0..1
export const lfoDepth = d => (d * 165 >> 6) / 256


// One LFO, ticked once per N samples.  `value` is the wave in 0..1 and `delay`
// its fade-in, 0..1, both as of the last tick.  The phase is a u32 cycle.
export class Lfo {
  constructor(rate) {
    this.ratio = 4437500000 * N / rate
    this.unit  = Math.floor(N * 25190424 / rate + 0.5)
    this.phase = 0
    this.delayState = 0
    this.rand  = 0
    this.value = 0.5
    this.delay = 1
  }


  set({speed, delay, sync, wave}) {
    this.delta = Math.floor(LFO_HZ[speed] * this.ratio)
    this.sync  = sync
    this.wave  = WAVES.indexOf(wave)

    // The fade-in climbs half its count doing nothing, then fades the rest
    const a = 99 - delay
    if (a == 99) this.inc1 = this.inc2 = Infinity
    else {
      const n = (16 + (a & 15)) << 1 + (a >> 4)
      this.inc1 = this.unit * n
      this.inc2 = this.unit * Math.max(0x80, n & 0xff80)
    }
  }


  keydown() {
    if (this.sync) this.phase = 0x7fffffff
    this.delayState = 0
  }


  tick() {
    const p = this.phase = this.phase + this.delta >>> 0
    let x

    switch (this.wave) {
    case 0:
      x = p >>> 7
      if (p >>> 31) x = ~x
      x &= 0xffffff
      break
    case 1: x = (~p ^ 0x80000000) >>> 8; break
    case 2: x = (p ^ 0x80000000) >>> 8; break
    case 3: x = (~p >>> 7) & 1 << 24; break
    case 4: x = (1 + Math.sin(2 * Math.PI * p / 2 ** 32)) * (1 << 23); break
    case 5:
      if (p < this.delta) this.rand = this.rand * 179 + 17 & 0xff
      x = ((this.rand ^ 0x80) + 1) << 16
      break
    default: x = 1 << 23
    }
    this.value = x / (1 << 24)

    const s = this.delayState
    const d = s + (s < 2 ** 31 ? this.inc1 : this.inc2)
    if (0xffffffff < d) this.delay = 1
    else {
      this.delayState = d
      this.delay = d < 2 ** 31 ? 0 :
        (Math.floor(d / 128) & 0xffffff) / (1 << 24)
    }
  }
}
