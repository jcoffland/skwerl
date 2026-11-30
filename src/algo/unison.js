// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {mix32} from './seed.js'

// The unison stack: what a detune knob and a spread mode make of a lane index,
// and how a lane set that MOVES gets from one shape to the next.
//
// Shared by everything that stacks detuned copies of one phase -- the
// Wavetable reading a pyramid of frames, the Waveshaper generating a polyBLEP
// waveform -- because none of this is about how a lane is read.  A lane's
// pitch, where it is panned, what phase it starts on and what happens when the
// count changes are the same questions whatever is on the other end, and two
// answers to them would be two components that call themselves unison and do
// not agree.
//
// What the caller still owns is the lanes' PHASE accumulators: their layout
// differs (the Wavetable keeps one per voice per channel), the kernel reads
// them directly, and a reader has to be free to hold them however suits it.
// `seedGrown` is the one place this reaches into them, and it is handed the
// array.

// Unison stacks are odd so they keep a centre voice, so the knob counts pairs
// and the stack is 2n + 1.  It used to pick from a fixed list [1, 3, 5, 7, 15,
// 31, 63]; the first four of those are 2n + 1 for the same knob value, so only
// a patch that used the top three settings moves.
export const UNISON_MAX = 31

export const lanesFor = v =>
  2 * (0 < v ? (UNISON_MAX < v ? UNISON_MAX : Math.round(v)) : 0) + 1

// 63 lanes, which a kernel's MAXL has to match (rounded up to a multiple of
// 4).  Ordered so a NaN knob gives one lane rather than reaching an
// allocation.
export const MAX = lanesFor(UNISON_MAX)

export const SPREADS = ['even', 'center', 'random', 'octave', 'fifth']

const UFADE = 0.1    // seconds to walk onto a new unison layout
const SPAN  = 4      // octaves the interval spreads cycle through
const pWrap = p => p - Math.floor(p)

// Fixed tables, so a patch always sounds the same: detune offsets for
// 'random' spread, the phase offsets `phspread` scales, and a drift rate per
// lane.  The phase set is irregular on purpose -- evenly spaced offsets make N
// copies of a sine cancel almost exactly at onset.  The first entry of the
// first two is 0, so a single unison voice is unaffected by either control.
//
// The drift rates are irregular for the same kind of reason: lanes sharing a
// rate drift in lockstep, which is one lane wobbling rather than a stack
// coming apart.  Lane 0 drifts like the rest -- there is nothing special about
// the centre of a detune fan once it is moving, and holding one lane still
// would be audible as the one pitch that does not.
const RND   = new Float64Array(MAX)
const PHOFF = new Float64Array(MAX)
const DRATE = new Float64Array(MAX)

const D_LO = 0.05
const D_HI = 0.5

{
  let s = 0x2545f491
  const next = () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return (s >>> 0) / 4294967296
  }

  for (let u = 1; u < MAX; u++) {
    RND[u]   = next() * 2 - 1
    PHOFF[u] = next()
  }

  for (let u = 0; u < MAX; u++)
    DRATE[u] = D_LO * Math.pow(D_HI / D_LO, next())
}


// The ports a component with a stack declares.  Fresh objects every call --
// AudioComponent.getConfig fills each port in place.
//
// `phspread` defaults to full, not to none: at 0 every lane starts on the same
// phase, so a stack summed at 1/sqrt(n) comes out sqrt(n) hot until the detune
// pulls it apart -- 18dB for 63 lanes, on every note, and the one part of a
// unison stack nothing downstream can undo.  PHOFF is fixed, so full spread is
// still the same sound every time.
//
// `drift` is off by default: a stack that drifts is a choice, and a patch
// saved before it existed has to sound as it did.
export const unisonPorts = () => ({
  unison: {
    type: 'scalar', scale: 'linear', min: 0, max: UNISON_MAX, step: 1,
    default: 0, format: 'unison',
  },
  detune: {
    type: 'scalar', scale: 'linear', min: 0, max: 100, default: 10,
    format: 'int',
  },
  spread: {type: 'enum', choices: SPREADS, default: 'even'},
  width: {
    type: 'scalar', scale: 'linear', min: 0, max: 1, default: 0.5,
    format: 'percent',
  },
  phspread: {
    type: 'scalar', scale: 'linear', min: 0, max: 1, default: 1,
    format: 'percent',
  },
  drift: {
    type: 'scalar', scale: 'linear', min: 0, max: 50, default: 0,
    format: 'int',
  },
})


// Detune in cents for unison voice u of n.
//
// The stack is PAIRED, not a line: lane 0 is the centre and the rest fan
// outward two at a time, which is the order the pan law spreads them in (see
// UnisonStack.layout).  So `t` is paired too -- `k` is the pair, `s` the side
// of it -- and it still runs -1..1 with the outermost pair at the ends.
//
// It used to run straight across u, which disagreed with the pan law about
// which lane was the centre: the -d extreme landed on the lane panned dead
// centre, the undetuned lane was panned off to one side, and the interval
// modes -- which were already written in pairs -- gave their ROOT a -d offset
// it was never meant to have.  The pitch set is unchanged; which lane holds
// which pitch is not.
//
// The two interval modes cycle their octave rather than climbing one per pair.
// Unbounded, a full stack reached 31 octaves -- five million cycles per
// sample, twelve million times Nyquist -- and every lane past the first few
// was pure aliasing.  SPAN keeps the first eight lanes exactly as they were,
// which covers every stack the old fixed list could ask for; past that, a lane
// that used to alias now doubles a lower one.
export function cents(mode, u, n, d) {
  const k = Math.ceil(u / 2)
  const s = u & 1 ? 1 : -1
  const t = s * k / Math.max(1, n >> 1)

  switch (mode) {
  case 'center': return d * t * Math.abs(t)   // clustered near the centre
  case 'random': return d * RND[u]

  case 'octave':
    return 1200 * (k ? 1 + (k - 1) % SPAN : 0) * s + d * t

  // ...which climbs rather than pairing: a fifth stack is a chord, so it goes
  // one way only, and the pairs are what the pan law makes of it
  case 'fifth':
    return 1200 * ((u >> 1) % SPAN) + (u & 1 ? 700 : 0) + d * t

  default:       return d * t                 // 'even'
  }
}


export default class UnisonStack {
  constructor(nVoices, rate) {
    // Cached layout per voice, rebuilt when a control moves
    this.lanes = Array.from({length: nVoices}, () => ({
      n:     0,
      ratio: new Float64Array(MAX),   // what the DSP reads: base, plus drift
      base:  new Float64Array(MAX),   // ...and what the controls decided
      lr:    new Float64Array(MAX),   // log2(ratio), for the level
      off:   new Float64Array(MAX),
      gl:    new Float64Array(MAX),
      gr:    new Float64Array(MAX),

      // The stack the DSP actually reads: `en` lanes at `eg`/`er`, on the way
      // from the `fn` lanes at `fg`/`fr` to the target above (see layout)
      en:    0, eg: new Float64Array(MAX), er: new Float64Array(MAX),
      fn:    0, fg: new Float64Array(MAX), fr: new Float64Array(MAX),
      pos:   1,                       // how far along that walk, 0..1
      grew: -1,                       // first lane coming into use, or -1
      drifted: false,
    }))

    // Drift phase per voice per lane
    this.dphase = new Float64Array(nVoices * MAX)

    // The walk advances once a BLOCK, not once a sample (see layout)
    this.step = _BLOCK_ / Math.max(_BLOCK_, rate * UFADE)
  }


  at(vo) {return this.lanes[vo]}


  // Unison layout, recomputed only when a control moves -- and WALKED onto,
  // because a lane set is not a continuous thing.  `gain` is 1/sqrt(n), so a
  // lane count that steps re-scales every lane already sounding, and the lanes
  // it adds or drops appear and vanish at whatever value they held: measured,
  // one step of the knob is a slope ten times the waveform's own and up to
  // 13dB of level.  The knob used to pick from [1, 3, 5, 7, 15, 31, 63], so a
  // drag was six of those; counting pairs makes it thirty-one.
  //
  // So the gains the DSP reads (`eg`/`er`) walk from what was sounding to what
  // the new layout asks for, a departing lane walks to zero, and the lane
  // count the DSP reads (`en`) covers both sets until it arrives.
  //
  // Per BLOCK, not per sample: a gain is a block constant, which is what lets
  // a SIMD kernel take it, and over UFADE that is 37 steps of a fortieth --
  // already below the slope the waveform reaches on its own.  Nothing is
  // walked onto the FIRST layout, which would fade a note in.
  //
  // The ratios are not walked, only the gains.  A lane whose detune moves is a
  // lane whose pitch moves, and phase stays continuous through that -- it is
  // the pitch snap any synth gives you for turning the knob, not a click.
  layout(vo, n, d, mode, width, psp) {
    const l = this.lanes[vo]

    if (l.n != n || l.d != d || l.mode != mode || l.width != width ||
        l.psp != psp) {
      // What is sounding right now is what the walk departs from
      l.fg.set(l.eg)
      l.fr.set(l.er)
      l.fn  = l.en
      l.pos = l.n ? 0 : 1
      // A lane past the set that was sounding is one coming into use -- of
      // which the FIRST layout has none, or every phase in the stack would be
      // seeded before a note had even been played
      l.grew = l.n && l.en < n ? l.en : -1

      Object.assign(l, {n, d, mode, width, psp})
      const gain = 1 / Math.sqrt(n)
      const rank = Math.max(1, Math.floor(n / 2))

      for (let u = 0; u < n; u++) {
        const oct = cents(mode, u, n, d) / 1200

        l.base[u] = l.ratio[u] = Math.pow(2, oct)
        l.lr[u]   = oct
        l.off[u]  = psp * PHOFF[u]

        // Pairs spread outward from a centred first voice, so neighbouring
        // detunes land on opposite sides.  Equal power, scaled so a centred
        // voice is unity in both channels rather than the -3dB a raw cos/sin
        // law gives: one voice down the middle has to reach full scale, or
        // unipolar mode never touches 0 or 1.
        const x = u ? width * (u & 1 ? 1 : -1) * Math.ceil(u / 2) / rank : 0
        const a = (x + 1) * Math.PI / 4
        l.gl[u] = Math.SQRT2 * Math.cos(a) * gain
        l.gr[u] = Math.SQRT2 * Math.sin(a) * gain
      }

      if (1 <= l.pos) {
        l.eg.set(l.gl)
        l.er.set(l.gr)
        l.en = n
      } else l.en = Math.max(l.fn, n)
    }

    if (l.pos < 1) {
      l.pos = Math.min(1, l.pos + this.step)

      // A lane outside a set has no gain in it: past `fn` it is arriving, past
      // `n` it is leaving, and either way that end of the walk is zero
      for (let u = 0; u < l.en; u++) {
        const f0 = u < l.fn ? l.fg[u] : 0
        const f1 = u < l.fn ? l.fr[u] : 0
        const t0 = u < n ? l.gl[u] : 0
        const t1 = u < n ? l.gr[u] : 0

        l.eg[u] = f0 + (t0 - f0) * l.pos
        l.er[u] = f1 + (t1 - f1) * l.pos
      }

      if (1 <= l.pos) l.en = n
    }

    return l
  }


  // Per-lane pitch drift, on top of the layout the controls decided.
  //
  // A unison stack is a stack of exactly-related pitches, and what a real
  // ensemble never is is exact.  So each lane wanders around its own detune at
  // its own slow rate, and the stack never quite repeats.
  //
  // Only the RATIO moves.  `lr` -- the lane's detune in octaves, which picks a
  // band-limited level -- is deliberately left where it is: it is what a
  // kernel buckets lanes by, a few cents cannot move a lane between pyramid
  // levels, and re-bucketing every block to prove it would cost more than the
  // drift does.
  //
  // Per BLOCK, not per sample.  At the top of the range that is a quarter of a
  // cent between blocks -- far below the slope a detuned lane has anyway --
  // and a moving ratio is the one thing layout() already says is fine to step,
  // being a pitch move rather than a discontinuity.
  drift(vo, l, depth, rate) {
    if (!depth) {
      // Back to the layout's own ratios, once, and then nothing at all: the
      // knob at zero has to cost a test and not a pass over the lanes
      if (l.drifted) {
        l.ratio.set(l.base)
        l.drifted = false
      }

      return
    }

    l.drifted = true
    const at  = vo * MAX
    const dt  = _BLOCK_ / rate

    for (let u = 0; u < l.en; u++) {
      const ph = this.dphase[at + u] + DRATE[u] * dt
      this.dphase[at + u] = ph - Math.floor(ph)

      l.ratio[u] = l.base[u] *
        Math.pow(2, depth * Math.sin(2 * Math.PI * ph) / 1200)
    }
  }


  // A lane coming into use resumes from wherever it was last left, which says
  // nothing about where the rest of the stack is: 31 lanes that had drifted
  // apart plus two arriving on a phase of zero measured 13dB louder than the
  // stack they joined.  So it is seeded, at the centre lane spread by PHOFF --
  // the same irregular set `phspread` scales, at full width whatever
  // `phspread` is.  Arriving TOGETHER is the thing to avoid: 16 coherent lanes
  // walking in is a 10dB swell, which is no better than the click, and PHOFF is
  // fixed so a patch still sounds the same every time.
  //
  // `phase` is the caller's own per-lane accumulator array and `at` the base
  // index of the set to seed -- one call per channel, since a reader may keep
  // a set per channel.  Clearing `grew` is the caller's, once every channel
  // has been done.
  seedGrown(l, phase, at) {
    for (let u = l.grew; u < l.n; u++)
      phase[at + u] = pWrap(phase[at] + PHOFF[u])
  }
}
