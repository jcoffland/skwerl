// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The sung-vowel formant table, and how a point between its entries is read.
// One place, because two of them would be two components that both call
// themselves vowels and do not agree: FOF builds a grain out of these numbers
// and Formant builds a filter bank out of the same ones, and the only thing
// they share is this.
//
// The numbers are the Csound manual's Appendix D -- Bennett and Rodet's
// measurements of sung vowels -- five registers by five vowels by five
// formants, each a centre frequency in Hz, a level in dB against F1, and a
// bandwidth in Hz.  Registers are ordered by pitch, so a knob across them runs
// bass to soprano.
//
// A LEVEL is what it is in the table it came from: the amplitude that formant
// is given, in dB against F1.  Csound's own examples put it straight through
// `ampdb` into a `fof` generator's amplitude, and that is what FOF does with
// it.  Formant hands it to a bell of that many dB, which is the same number
// meaning the same thing on the other side of the source-filter line.

export const VOWELS    = ['a', 'e', 'i', 'o', 'u']
export const REGISTERS = ['bass', 'tenor', 'countertenor', 'alto', 'soprano']
export const FORMANTS  = 5

// Which set of numbers.  `sung` is the measured one below; `lama` is the
// original Delay Lama's own, which is a different instrument rather than a
// different opinion about the same one -- see LAMA.
export const TABLES = ['sung', 'lama']

// A formant's three numbers are interleaved -- `out[i * STRIDE + FREQ]` -- so
// a caller on the audio thread holds one buffer instead of three
export const STRIDE = 3
export const FREQ   = 0
export const LEVEL  = 1
export const BW     = 2

// Exported so the interpolator can be checked against the numbers it was built
// from, rather than against a second copy of them written out in a test
export const TABLE = {
  bass: {
    a: [[600, 1040, 2250, 2450, 2750], [0, -7, -9, -9, -20],
      [60, 70, 110, 120, 130]],
    e: [[400, 1620, 2400, 2800, 3100], [0, -12, -9, -12, -18],
      [40, 80, 100, 120, 120]],
    i: [[250, 1750, 2600, 3050, 3340], [0, -30, -16, -22, -28],
      [60, 90, 100, 120, 120]],
    o: [[400, 750, 2400, 2600, 2900], [0, -11, -21, -20, -40],
      [40, 80, 100, 120, 120]],
    u: [[350, 600, 2400, 2675, 2950], [0, -20, -32, -28, -36],
      [40, 80, 100, 120, 120]],
  },
  tenor: {
    a: [[650, 1080, 2650, 2900, 3250], [0, -6, -7, -8, -22],
      [80, 90, 120, 130, 140]],
    e: [[400, 1700, 2600, 3200, 3580], [0, -14, -12, -14, -20],
      [70, 80, 100, 120, 120]],
    i: [[290, 1870, 2800, 3250, 3540], [0, -15, -18, -20, -30],
      [40, 90, 100, 120, 120]],
    o: [[400, 800, 2600, 2800, 3000], [0, -10, -12, -12, -26],
      [70, 80, 100, 130, 135]],
    u: [[350, 600, 2700, 2900, 3300], [0, -20, -17, -14, -26],
      [40, 60, 100, 120, 120]],
  },
  countertenor: {
    a: [[660, 1120, 2750, 3000, 3350], [0, -6, -23, -24, -38],
      [80, 90, 120, 130, 140]],
    e: [[440, 1800, 2700, 3000, 3300], [0, -14, -18, -20, -20],
      [70, 80, 100, 120, 120]],
    i: [[270, 1850, 2900, 3350, 3590], [0, -24, -24, -36, -36],
      [40, 90, 100, 120, 120]],
    o: [[430, 820, 2700, 3000, 3300], [0, -10, -26, -22, -34],
      [40, 80, 100, 120, 120]],
    u: [[370, 630, 2750, 3000, 3400], [0, -20, -23, -30, -34],
      [40, 60, 100, 120, 120]],
  },
  alto: {
    a: [[800, 1150, 2800, 3500, 4950], [0, -4, -20, -36, -60],
      [80, 90, 120, 130, 140]],
    e: [[400, 1600, 2700, 3300, 4950], [0, -24, -30, -35, -60],
      [60, 80, 120, 150, 200]],
    i: [[350, 1700, 2700, 3700, 4950], [0, -20, -30, -36, -60],
      [50, 100, 120, 150, 200]],
    o: [[450, 800, 2830, 3500, 4950], [0, -9, -16, -28, -55],
      [70, 80, 100, 130, 135]],
    u: [[325, 700, 2530, 3500, 4950], [0, -12, -30, -40, -64],
      [50, 60, 170, 180, 200]],
  },
  soprano: {
    a: [[800, 1150, 2900, 3900, 4950], [0, -6, -32, -20, -50],
      [80, 90, 120, 130, 140]],
    e: [[350, 2000, 2800, 3600, 4950], [0, -20, -15, -40, -56],
      [60, 100, 120, 150, 200]],
    i: [[270, 2140, 2950, 3900, 4950], [0, -12, -26, -26, -44],
      [60, 90, 100, 120, 120]],
    o: [[450, 800, 2830, 3800, 4950], [0, -11, -22, -22, -50],
      [40, 80, 100, 120, 120]],
    u: [[325, 700, 2700, 3800, 4950], [0, -16, -35, -40, -60],
      [50, 60, 170, 180, 200]],
  },
}

// The original's own formants (dsp/voice.c, FORMANT_FREQS/FORMANT_BW): three
// per vowel, one bandwidth per formant whatever the vowel, and no level table
// at all -- every one is struck at unit amplitude.
//
// It is NOT the same vowels under another name.  What it calls "a" is 280/600,
// which is an /u/; what it calls "i" is 800/1150, which is an /a/.  So its
// sweep does not run a-e-i-o-u, and that mislabelling is a good part of why it
// sounds like a monk: two low formants close together with a deep valley above
// them, and one isolated high resonance.  Kept exactly as it is, because the
// point of having it is to sound like the thing it came from.
const LAMA_F = [
  [280, 450, 800, 350, 270],          // F1, by vowel
  [600, 800, 1150, 2000, 2140],       // F2
  [2240, 2830, 2900, 2800, 2950],     // F3
]
const LAMA_BW = [32.5, 47.5, 62.5]

// Absent.  The sung table has five formants and this one has three, so the top
// two are given a level nothing survives (dbToLevel floors at -60) and
// frequencies that keep the set in order for anything that walks it.
const GONE = -60

const LAMA = Object.fromEntries(VOWELS.map((v, i) => [v, [
  [...LAMA_F.map(r => r[i]), LAMA_F[2][i] * 1.2, LAMA_F[2][i] * 1.4],
  [0, 0, 0, GONE, GONE],              // no level table: all struck at unity
  [...LAMA_BW, LAMA_BW[2], LAMA_BW[2]],
]]))

const NV   = VOWELS.length
const NR   = REGISTERS.length
const SPAN = FORMANTS * STRIDE

// The table flattened, with the two FREQUENCIES held as logarithms.  Both axes
// are then geometric, which is what they are physically -- a register is a
// vocal tract's length, and a bandwidth tracks the formant it belongs to -- and
// it also puts a spline overshoot out of reach of zero, where a frequency
// interpolated linearly could land.
const flatten = rows => {
  const out = new Float32Array(rows.length * NV * SPAN)

  rows.forEach((row, r) => {
    for (let v = 0; v < NV; v++) {
      const [freq, level, bw] = row[VOWELS[v]]
      const at = (r * NV + v) * SPAN

      for (let i = 0; i < FORMANTS; i++) {
        out[at + i * STRIDE + FREQ]  = Math.log(freq[i])
        out[at + i * STRIDE + LEVEL] = level[i]
        out[at + i * STRIDE + BW]    = Math.log(bw[i])
      }
    }
  })

  return out
}

const CTL  = flatten(REGISTERS.map(r => TABLE[r]))

// One register, because the original has no voice types: `register` scales
// every formant together instead, which is its `formant_scale` (0.75 to 1.25 --
// a head size rather than a singer).
const LCTL = flatten([LAMA])
const LAMA_SCALE = [0.75, 1.25]


// NaN reads as 0 rather than reaching an index: a modulation mode with nothing
// behind it can still put one on a port (see the NaN backstop in the output
// stage)
const clamp01 = x => 0 < x ? (1 < x ? 1 : x) : 0

// Catmull-Rom through four control points, `t` between the middle pair.  The
// vowel axis is a spline rather than a lerp so the sweep through five points
// has no corner at each one -- which is what the original does too.
const spline = (p0, p1, p2, p3, t) => {
  const t2 = t * t

  return 0.5 * (2 * p1 + (p2 - p0) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (3 * p1 - 3 * p2 + p3 - p0) * t2 * t)
}


// One control point, blended across the register axis.  Vowel indices outside
// the table clamp to its ends, which duplicates the endpoints and so makes the
// spline pass through all five vowels rather than starting inside them.
const ctl = (tbl, r0, rt, vi, at) => {
  const v = vi < 0 ? 0 : (NV - 1 < vi ? NV - 1 : vi)
  const a = tbl[(r0 * NV + v) * SPAN + at]
  if (!rt) return a

  return a + rt * (tbl[((r0 + 1) * NV + v) * SPAN + at] - a)
}


// Registers are blended LINEARLY where vowels are splined: five named voices
// are five measurements and not samples of one curve, so a spline across them
// would overshoot into a voice with no bottom to it.
const axis = (tbl, r0, rt, seg, t, at) =>
  spline(ctl(tbl, r0, rt, seg - 1, at), ctl(tbl, r0, rt, seg, at),
    ctl(tbl, r0, rt, seg + 1, at), ctl(tbl, r0, rt, seg + 2, at), t)


// The five formants at a point on the two axes, into `out` (FORMANTS * STRIDE
// long).  Allocates nothing, so it can be called whenever a parameter moves.
//
// `shift` moves every formant together, in semitones, and `bw` widens or
// narrows all of them: both consumers want both, and neither should be working
// out what a semitone is for itself.
export function formantsAt(out, vowel, register, shift = 0, bw = 1,
  table = 'sung') {
  const u   = clamp01(vowel) * (NV - 1)
  const seg = Math.min(NV - 2, Math.floor(u))
  const t   = u - seg

  const lama = table == 'lama'
  const tbl  = lama ? LCTL : CTL
  const reg  = clamp01(register)

  // The sung table blends between voice types; the lama one has none, so its
  // register scales every formant together the way the original's does
  let r0 = 0, rt = 0, lf = shift * Math.LN2 / 12

  if (lama) {
    const [lo, hi] = LAMA_SCALE
    lf += Math.log(lo + reg * (hi - lo))
  } else {
    const rp = reg * (NR - 1)
    r0 = Math.min(NR - 2, Math.floor(rp))
    rt = rp - r0
  }

  const lb = Math.log(0 < bw ? bw : 1e-3)

  for (let i = 0; i < FORMANTS; i++) {
    const at = i * STRIDE

    out[at + FREQ]  = Math.exp(axis(tbl, r0, rt, seg, t, at + FREQ) + lf)
    out[at + LEVEL] = axis(tbl, r0, rt, seg, t, at + LEVEL)
    out[at + BW]    = Math.exp(axis(tbl, r0, rt, seg, t, at + BW) + lb)
  }

  return out
}


// What a position on either axis is called, for a control that has to say.  A
// point between two entries is named after both.
const named = (names, x) => {
  const p = clamp01(x) * (names.length - 1)
  const i = Math.min(names.length - 2, Math.floor(p))
  const t = p - i

  if (t < 0.05) return names[i]
  if (0.95 < t) return names[i + 1]
  return `${names[i]}–${names[i + 1]}`
}

export const vowelName    = v => named(VOWELS, v)
export const registerName = r => named(REGISTERS, r)
