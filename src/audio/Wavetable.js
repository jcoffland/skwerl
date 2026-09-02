import WaveTable, {WaveMorph, sampleFarrow, levelFade}
  from '../algo/WaveTable.js'
import WaveKernel  from '../algo/WaveKernel.js'
import VoiceValues from '../engine/VoiceValues.js'

// Wavetable oscillator: the signal-generation half of an oscillator, like
// Waveshaper, but reading a stack of band-limited single-cycle frames instead
// of an analytic waveform.  Reads a stereo phase bus (0..1 per voice/channel)
// from PhaseGen or SyncPhase; the phase increment is derived from that signal,
// which is what picks the band-limited level (see WaveTable.js).
//
// `index` sweeps the frame stack and interpolates between neighbors.  Unison
// runs up to MAX detuned copies per channel, each with its own phase
// accumulator driven by the same increment scaled by its pitch ratio.
//
// Those accumulators need to know when the phase producer restarts, and the
// phase signal cannot say: a reset from 0.9 to 0.0 is indistinguishable from a
// normal 0.1 increment.  So `gate` (wire it alongside PhaseGen's) resyncs the
// stack on its rising edge; a backwards jump of more than half a cycle is
// caught as well, which covers a hard sync arriving with no gate.
//
// The table itself lives in config.data: `src` names a media-library file,
// `table` holds an embedded copy for one loaded from elsewhere, and `frames`
// holds a frame DOCUMENT the patch owns outright -- the same document a
// distortion's curves are, since `T_k(cos t) = cos kt` makes a stack of transfer
// curves and a wavetable the same object (see engine/frameDoc.js and
// docs/Wavetable_Editor.md).  Either way the samples reach this side as
// `_levels`, a pyramid built by MediaResolve on the main thread -- see onEdit.

// Unison stacks are odd so they keep a centre voice, so the knob counts pairs
// and the stack is 2n + 1.  It used to pick from a fixed list [1, 3, 5, 7, 15,
// 31, 63]; the first four of those are 2n + 1 for the same knob value, so only
// a patch that used the top three settings moves.
export const UNISON_MAX = 31

export const lanesFor = v =>
  2 * (0 < v ? (UNISON_MAX < v ? UNISON_MAX : Math.round(v)) : 0) + 1

// 63 lanes, which the kernel's MAXL has to match (rounded up to a multiple of
// 4).  Ordered so a NaN knob gives one lane rather than reaching the
// allocation.
const MAX     = lanesFor(UNISON_MAX)
const FADE    = 0.01   // seconds to crossfade a table swap
const UFADE   = 0.1    // ...and to walk onto a new unison layout
const SPAN    = 4      // octaves the interval spreads cycle through
const pWrap   = p => p - Math.floor(p)
const clamp01 = v => 0 < v ? (1 < v ? 1 : v) : 0

// Fixed tables, so a patch always sounds the same: detune offsets for
// 'random' spread, and the phase offsets `phspread` scales.  The phase set is
// irregular on purpose -- evenly spaced offsets make N copies of a sine
// cancel almost exactly at onset.  The first entry of each is 0, so a single
// unison voice is unaffected by either control.
const RND   = new Float64Array(MAX)
const PHOFF = new Float64Array(MAX)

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
}


export default class Wavetable {
  constructor(ctx) {
    const nv = ctx.voices.length

    this.lastPhase = new Float64Array(nv * _CHS_)        // prev input phase
    this.lastDt    = new Float64Array(nv * _CHS_)        // prev increment
    this.uphase    = new Float64Array(nv * _CHS_ * MAX)  // unison phases

    this.lastGate = new Float32Array(nv)                 // prev gate sample

    // Per-block scratch: gate edges, master phase, increment, resync points
    this.gbuf = new Uint8Array(_BLOCK_)
    this.pbuf = new Float64Array(_BLOCK_)
    this.dbuf = new Float64Array(_BLOCK_)
    this.rst  = new Uint8Array(_BLOCK_)

    // Frame position per sample, shared by every lane of a voice
    this.ibuf  = new Float64Array(_BLOCK_)
    this.a0buf = new Int32Array(_BLOCK_)
    this.a1buf = new Int32Array(_BLOCK_)
    this.fbuf  = new Float64Array(_BLOCK_)

    // Channel accumulators.  f64 so summing 63 lanes doesn't round on every
    // add, and so a shared pass can feed both channels from one set of reads.
    this.accL = new Float64Array(_BLOCK_)
    this.accR = new Float64Array(_BLOCK_)

    // Cached unison layout per voice, rebuilt when a control moves
    this.uni = Array.from({length: nv}, () => ({
      n:     0,
      ratio: new Float64Array(MAX),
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
    }))

    // Lane bucketing for the SIMD path: level, crossfade weight, and which
    // lane each kernel slot came from
    this.kLevel = new Int32Array(MAX)
    this.kFade  = new Float64Array(MAX)
    this.kSlot  = new Int32Array(MAX)

    this.morph    = new WaveMorph()
    this.table    = WaveTable.default()
    this.kernel   = WaveKernel.create(this.table.size)

    // Where each voice is in the table, for the front panel
    this.vIndex = new Float64Array(ctx.voices.length)
    this.shown  = new VoiceValues(ctx.voices.length)

    // Swapping tables mid-note steps the waveform, so the old one is held and
    // crossfaded out.  fadePos runs 0..1 across the whole block set, not per
    // voice, since the swap is global.
    this.fadeFrom = null
    this.fadePos  = 1
    this.fadeStep = 1 / Math.max(1, ctx.rate * FADE)

    // The unison walk advances once a BLOCK, not once a sample (see layout)
    this.uniStep = _BLOCK_ / Math.max(_BLOCK_, ctx.rate * UFADE)
  }


  static get config() {
    return {
      name:   'Wavetable',
      cat:    'oscillator',
      width:  4,
      height: 3,
      resize: {minX: 4, maxX: 12, minY: 3, maxY: 8},

      inputs: {
        phase: {type: 'audio'},
        pm:    {type: 'signal'},
        gate:  {type: 'signal'},

        index: {
          type:    'signal',
          scale:   'linear',
          min:     0,
          max:     1,
          default: 0,
          format:  'percent',
        },

        unison: {
          type:    'scalar',
          scale:   'linear',
          min:     0,
          max:     UNISON_MAX,
          step:    1,
          default: 0,
          format:  'unison',
        },

        detune: {
          type:    'scalar',
          scale:   'linear',
          min:     0,
          max:     100,
          default: 10,
          format:  'int',
        },

        spread: {
          type:    'enum',
          choices: ['even', 'center', 'random', 'octave', 'fifth'],
          default: 'even',
        },

        width: {
          type:    'scalar',
          scale:   'linear',
          min:     0,
          max:     1,
          default: 0.5,
          format:  'percent',
        },

        // Spread by default, not stacked: at 0 every lane starts on the same
        // phase, so a stack summed at 1/sqrt(n) comes out sqrt(n) hot until the
        // detune pulls it apart -- 18dB for 63 lanes, on every note, and the
        // one part of a unison stack nothing downstream can undo.  PHOFF is
        // fixed, so full spread is still the same sound every time.
        phspread: {
          type:    'scalar',
          scale:   'linear',
          min:     0,
          max:     1,
          default: 1,
          format:  'percent',
        },

        bipolar: {type: 'scalar', min: 0, max: 1, default: 1},
        smooth:  {type: 'scalar', min: 0, max: 1, default: 1},
      },

      outputs: {signal: {type: 'audio'}},

      // Named `wave`, not `index`: a compound face resolves a ref against
      // inputs before state, so it would collide with the index input
      state:   {wave: {}},

      // src/name identify a media-library table; the samples are fetched from
      // it and pushed separately, so nothing large is persisted.  `frames` is
      // the other way to hold one: the DESCRIPTIONS, in the patch, editable --
      // which is what the panel's `Edit frames` turns a reference into, and which
      // takes precedence over `src` when it is there.
      data: {src: null, name: 'default', frameSize: 2048, table: null,
        frames: null, frame: 0},

      ui: [
        {state: 'wave', ui: 'wavetable', media: ['wavetable'],
          l: 0, t: 0, w: 4, h: 1.6},

        {input: 'index',  ui: 'knob', l: 0, t: 1.65, w: 0.8, h: 0.85},
        {input: 'unison', ui: 'knob', l: 0.8, t: 1.65, w: 0.8, h: 0.85},
        {input: 'detune', ui: 'knob', l: 1.6, t: 1.65, w: 0.8, h: 0.85},
        {input: 'width', ui: 'knob', l: 2.4, t: 1.65, w: 0.8, h: 0.85},
        {input: 'phspread', ui: 'knob', label: 'phase',
          l: 3.2, t: 1.65, w: 0.8, h: 0.85},

        {input: 'spread',  ui: 'select', l: 0, t: 2.55, w: 1.8, h: 0.4},
        {input: 'bipolar', ui: 'button', icon: 'Bipolar',
          l: 1.9, t: 2.55, w: 1, h: 0.4},
        {input: 'smooth',  ui: 'button', icon: 'Smooth',
          l: 2.95, t: 2.55, w: 1, h: 0.4},
      ]
    }
  }


  // config.data changed.  The samples arrive as a prebuilt pyramid (_levels)
  // pushed by MediaResolve -- decoding and building here would stall the audio
  // thread for tens of milliseconds, which is a dropout.  No levels yet means
  // the built-in default, which is also what plays until they arrive.
  onEdit(config) {
    const data = config.data || {}
    let next   = WaveTable.default()

    // One frame rebuilt, which is what a drag in the frames editor pushes: it is
    // spliced into the pyramid this component is already playing, with no
    // crossfade -- the shape is being dragged, and a 10ms fade per mouse move is
    // a tremolo (see engine/MediaResolve.previewFrame).
    //
    // Only into a pyramid pushed FOR this component: the built-in default is
    // shared by every oscillator playing it.  Identity, not contents: the push
    // arrives cloned, so a repeat means another edit and any other data change
    // means none.
    if (data._frame && data._frame !== this._frame && data._levels) {
      this._frame = data._frame
      if (this.table.setFrame(data._frame.index, data._frame.levels))
        this.morph.invalidate()
      return
    }

    try {
      if (data._levels)
        next = WaveTable.fromLevels(data._levels, data._size || 2048)

    } catch (e) {
      console.log(`Wavetable: bad table data (${e.message})`)
    }

    if (next === this.table) return

    this._frame = data._frame ?? null

    this.fadeFrom = this.table
    this.fadePos  = 0
    this.table    = next

    if (!this.kernel || this.kernel.size != next.size)
      this.kernel = WaveKernel.create(next.size)
  }


  // What the front panel emphasizes: where each voice is in the table.  It goes
  // out as state rather than being read off the `index` port because state is
  // the one channel a linked compound's face carries -- a library Wavetable Osc
  // holds the face alone, with no inner component to subscribe (see
  // VoiceValues).
  update(config, ctx) {
    this.shown.update(config, ctx, 'wave', vo => this.vIndex[vo])
  }


  // Detune in cents for unison voice u of n.
  //
  // The stack is PAIRED, not a line: lane 0 is the centre and the rest fan
  // outward two at a time, which is the order the pan law spreads them in (see
  // layout).  So `t` is paired too -- `k` is the pair, `s` the side of it --
  // and it still runs -1..1 with the outermost pair at the ends.
  //
  // It used to run straight across u, which disagreed with the pan law about
  // which lane was the centre: the -d extreme landed on the lane panned dead
  // centre, the undetuned lane was panned off to one side, and the interval
  // modes -- which were already written in pairs -- gave their ROOT a -d
  // offset it was never meant to have.  The pitch set is unchanged; which lane
  // holds which pitch is not.
  //
  // The two interval modes cycle their octave rather than climbing one per
  // pair.  Unbounded, a full stack reached 31 octaves -- five million cycles
  // per sample, twelve million times Nyquist -- and every lane past the first
  // few was pure aliasing.  SPAN keeps the first eight lanes exactly as they
  // were, which covers every stack the old fixed list could ask for; past
  // that, a lane that used to alias now doubles a lower one.
  cents(mode, u, n, d) {
    const k = Math.ceil(u / 2)
    const s = u & 1 ? 1 : -1
    const t = s * k / Math.max(1, n >> 1)

    switch (mode) {
    case 'center': return d * t * Math.abs(t)   // clustered near the centre
    case 'random': return d * RND[u]

    case 'octave':
      return 1200 * (k ? 1 + (k - 1) % SPAN : 0) * s + d * t

    // ...which climbs rather than pairing: a fifth stack is a chord, so it
    // goes one way only, and the pairs are what the pan law makes of it
    case 'fifth':
      return 1200 * ((u >> 1) % SPAN) + (u & 1 ? 700 : 0) + d * t

    default:       return d * t                 // 'even'
    }
  }


  // Unison layout, recomputed only when a control moves -- and WALKED onto,
  // because a lane set is not a continuous thing.  `gain` is 1/sqrt(n), so a
  // lane count that steps re-scales every lane already sounding, and the lanes
  // it adds or drops appear and vanish at whatever value they held: measured,
  // one step of the knob is a slope ten times the waveform's own and up to 13dB
  // of level.  The knob used to pick from [1, 3, 5, 7, 15, 31, 63], so a drag
  // was six of those; counting pairs makes it thirty-one.
  //
  // So the gains the DSP reads (`eg`/`er`) walk from what was sounding to what
  // the new layout asks for, a departing lane walks to zero, and the lane count
  // the DSP reads (`en`) covers both sets until it arrives.
  //
  // Per BLOCK, not per sample: a gain is a block constant, which is what lets
  // the SIMD kernel take it, and over UFADE that is 37 steps of a fortieth --
  // already below the slope the waveform reaches on its own.  Nothing is
  // walked onto the FIRST layout, which would fade a note in.
  //
  // The ratios are not walked, only the gains.  A lane whose detune moves is a
  // lane whose pitch moves, and phase stays continuous through that -- it is
  // the pitch snap any synth gives you for turning the knob, not a click.
  layout(vo, n, d, mode, width, psp) {
    const l = this.uni[vo]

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
        const oct = this.cents(mode, u, n, d) / 1200

        l.ratio[u] = Math.pow(2, oct)
        l.lr[u]    = oct
        l.off[u]   = psp * PHOFF[u]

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
      l.pos = Math.min(1, l.pos + this.uniStep)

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


  // Gate edges for a voice, once ahead of the per-channel passes
  edges(vo, gate) {
    let lg = this.lastGate[vo]

    for (let s = 0; s < _BLOCK_; s++) {
      this.gbuf[s] = 0 < gate[s] && lg <= 0 ? 1 : 0
      lg = gate[s]
    }

    this.lastGate[vo] = lg
  }


  // Frame position per sample, hoisted out of the unison loop: every lane
  // reads the same frame pair, only at a different phase.  Returns true when
  // the index holds still for the whole block, which lets one morphed cycle
  // stand in for the pair -- see WaveMorph.
  frames(index, last) {
    const i0 = clamp01(index[0])
    let flat = true

    for (let s = 0; s < _BLOCK_; s++) {
      const idx = clamp01(index[s])
      const fp  = idx * last
      const a0  = fp | 0

      if (idx !== i0) flat = false
      this.ibuf[s]  = idx
      this.a0buf[s] = a0
      this.a1buf[s] = a0 < last ? a0 + 1 : a0
      this.fbuf[s]  = fp - a0
    }

    return flat
  }


  // Phase increments for one channel, and the block's largest, which picks the
  // band-limited level.  At a restart the difference isn't a rate at all --
  // hold the last one and resync the unison stack there.
  increments(pi, pch, pm) {
    let lp    = this.lastPhase[pi]
    let held  = this.lastDt[pi]
    let maxDt = 0

    for (let s = 0; s < _BLOCK_; s++) {
      const p = pWrap(pch[s] + pm[s])
      let dt  = p - lp
      if (dt < 0) dt += 1
      lp = p

      if (this.gbuf[s] || 0.5 < dt) {
        dt = held
        this.rst[s] = 1

      } else {
        this.rst[s] = 0
        held = dt
      }

      this.pbuf[s] = p
      this.dbuf[s] = dt
      if (maxDt < dt) maxDt = dt
    }

    this.lastPhase[pi] = lp
    this.lastDt[pi]    = held
    return maxDt
  }


  // True when one pass can serve both channels: the phase buses agree sample
  // for sample and the stack's per-channel state already matches.  The state
  // half is what makes it safe -- equal input phases do not make two
  // accumulators that drifted apart converge.  PhaseGen's stereo offset is
  // zero by default, so this is the usual case, and it halves the reads.
  synced(vo, n, phase) {
    const a = phase[0]
    const b = phase[1]
    for (let s = 0; s < _BLOCK_; s++) if (a[s] !== b[s]) return false

    const i = vo * _CHS_
    if (this.lastPhase[i] !== this.lastPhase[i + 1] ||
        this.lastDt[i]    !== this.lastDt[i + 1]) return false

    const p = i * MAX
    for (let u = 0; u < n; u++)
      if (this.uphase[p + u] !== this.uphase[p + MAX + u]) return false

    return true
  }


  // Carry a shared pass's state onto the second channel, so the next block's
  // sync check still sees the two agreeing.  Lanes past `n` are left alone;
  // raising unison simply costs one unshared block while they catch up.
  mirror(vo, n) {
    const i = vo * _CHS_
    this.lastPhase[i + 1] = this.lastPhase[i]
    this.lastDt[i + 1]    = this.lastDt[i]

    const p = i * MAX
    this.uphase.copyWithin(p + MAX, p, p + n)
  }


  // The SIMD path.  Lanes are bucketed by band-limited level and the kernel is
  // called once per bucket: a bucket shares the shift that turns a Q0.32 phase
  // into a table position, and WASM SIMD has no per-lane shift.  Normal detune
  // spans well under an octave, so this is usually one or two calls.
  //
  // The kernel accumulates across calls, so it is reset once and finished
  // once, and each lane's phase is read back into the component's own state --
  // the JS reader has to be able to take over on the next block.
  kernelPass(wt, lay, n, base, smooth, pi, both, ch) {
    const kn = this.kernel

    kn.samples(this.dbuf, this.pbuf, this.rst)
    kn.reset()

    for (let u = 0; u < n; u++) {
      const lvl = smooth ? wt.clampLevel(base + lay.lr[u]) : 0
      const k   = lvl | 0
      const f   = wt.maxLevel <= k ? 0 : levelFade(lvl)

      this.kLevel[u] = k
      this.kFade[u]  = 0 < f ? f : 0
    }

    for (let k = 0; k <= wt.maxLevel; k++) {
      let i = 0, faded = 0

      for (let u = 0; u < n; u++) {
        if (this.kLevel[u] != k) continue

        kn.lane(i, this.uphase[pi * MAX + u], lay.ratio[u], lay.off[u],
          (ch & 1) ? lay.er[u] : lay.eg[u], both ? lay.er[u] : 0, this.kFade[u])

        this.kSlot[i] = u
        if (0 < this.kFade[u]) faded = 1
        i++
      }

      if (!i) continue

      this.morph.level(k)
      if (faded) this.morph.level(k + 1)

      const to = (i + 3) & ~3
      kn.pad(i, to)
      kn.lanes(to, kn.levelOffset(k), kn.levelOffset(k + 1), kn.levelShift(k),
        faded)

      for (let j = 0; j < i; j++)
        this.uphase[pi * MAX + this.kSlot[j]] = kn.phaseOf(j)
    }

    kn.done()
  }


  emit(out, acc, bipolar) {
    if (bipolar) for (let s = 0; s < _BLOCK_; s++) out[s] = acc[s]
    else for (let s = 0; s < _BLOCK_; s++) out[s] = acc[s] * 0.5 + 0.5
  }


  process(inputs, outputs, ctx) {
    const wt   = this.table
    const mode = inputs.spread

    // Table being crossfaded out, if any.  Every voice walks the same ramp,
    // so it is read from the block's start position and advanced once at the
    // end.
    const from  = this.fadePos < 1 ? this.fadeFrom : null
    const start = this.fadePos
    const step  = this.fadeStep

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const bipolar = 0 < inputs.bipolar[vo]
      const smooth  = 0 < inputs.smooth[vo]
      const lay     = this.layout(vo, lanesFor(inputs.unison[vo]),
        inputs.detune[vo], mode, inputs.width[vo], inputs.phspread[vo])

      // The lanes to run: both sets while a layout change is being walked onto
      const n     = lay.en
      const pm    = inputs.pm[vo]
      const phase = inputs.phase[vo]

      // A lane coming into use resumes from wherever it was last left, which
      // says nothing about where the rest of the stack is: 31 lanes that had
      // drifted apart plus two arriving on a phase of zero measured 13dB louder
      // than the stack they joined.  So it is seeded, at the centre lane spread
      // by PHOFF -- the same irregular set `phspread` scales, at full width
      // whatever `phspread` is.  Arriving TOGETHER is the thing to avoid: 16
      // coherent lanes walking in is a 10dB swell, which is no better than the
      // click, and PHOFF is fixed so a patch still sounds the same every time.
      if (0 <= lay.grew) {
        for (let ch = 0; ch < _CHS_; ch++) {
          const p = (vo * _CHS_ + ch) * MAX
          for (let u = lay.grew; u < lay.n; u++)
            this.uphase[p + u] = pWrap(this.uphase[p] + PHOFF[u])
        }

        lay.grew = -1
      }

      this.edges(vo, inputs.gate[vo])

      // A held index lets one morphed cycle stand in for the frame pair.  The
      // fade path reads two tables whose frame counts may differ, so it keeps
      // to the general one for the 10ms it lasts.
      const flat = this.frames(inputs.index[vo], wt.last) && !from
      if (flat)
        this.morph.begin(wt, this.a0buf[0], this.a1buf[0], this.fbuf[0],
          this.kernel?.bank)

      const both = _CHS_ == 2 && this.synced(vo, n, phase)
      const accL = this.accL
      const accR = both ? this.accR : null

      for (let ch = 0; ch < _CHS_; ch++) {
        if (both && ch) break

        const pi    = vo * _CHS_ + ch
        const maxDt = this.increments(pi, phase[ch], pm)
        const base  = wt.levelBase(maxDt)

        // A four-wide group does four lanes' work whatever `n` is, and the
        // per-block cost is the same either way, so one lane loses to JS
        if (flat && this.kernel && 1 < n) {
          this.kernelPass(wt, lay, n, base, smooth, pi, both, ch)
          this.emit(outputs.signal[vo][ch], this.kernel.outL, bipolar)
          if (both) this.emit(outputs.signal[vo][1], this.kernel.outR, bipolar)
          continue
        }

        const obase = from ? from.levelBase(maxDt) : 0

        accL.fill(0)
        if (accR) accR.fill(0)

        for (let u = 0; u < n; u++) {
          const ratio = lay.ratio[u]
          const off   = lay.off[u]
          const g1    = (ch & 1) ? lay.er[u] : lay.eg[u]
          const g2    = accR ? lay.er[u] : 0

          // One log per channel, shifted by the lane's detune in octaves
          const lvl = smooth ? wt.clampLevel(base + lay.lr[u]) : 0
          const k   = lvl | 0
          const f   = wt.maxLevel <= k ? 0 : levelFade(lvl)

          const ui = pi * MAX + u
          let uph  = this.uphase[ui]

          // `uph + off` is left unwrapped: the readers mask the tap index, so
          // a phase in [0, 2) lands on exactly the taps its wrapped self would
          if (flat) {
            const L0 = wt.size >> k
            const b0 = this.morph.level(k)
            const b1 = 0 < f ? this.morph.level(k + 1) : null

            for (let s = 0; s < _BLOCK_; s++) {
              uph = this.rst[s] ? this.pbuf[s]
                : pWrap(uph + this.dbuf[s] * ratio)

              const ph = uph + off
              let v    = sampleFarrow(b0, L0, ph)
              if (b1) v += (sampleFarrow(b1, L0 >> 1, ph) - v) * f

              accL[s] += v * g1
              if (accR) accR[s] += v * g2
            }

          } else {
            const olvl = from && smooth
              ? from.clampLevel(obase + lay.lr[u]) : 0

            for (let s = 0; s < _BLOCK_; s++) {
              uph = this.rst[s] ? this.pbuf[s]
                : pWrap(uph + this.dbuf[s] * ratio)

              const a0 = this.a0buf[s]
              const a1 = this.a1buf[s]
              const ff = this.fbuf[s]
              const ph = uph + off
              let v    = wt.sampleLevel(k, a0, a1, ff, ph)
              if (0 < f) v += (wt.sampleLevel(k + 1, a0, a1, ff, ph) - v) * f

              if (from) {
                const w = start + s * step
                const a = from.read(this.ibuf[s], ph, olvl)
                v = w < 1 ? a + (v - a) * w : v
              }

              accL[s] += v * g1
              if (accR) accR[s] += v * g2
            }
          }

          this.uphase[ui] = uph
        }

        this.emit(outputs.signal[vo][ch], accL, bipolar)
        if (accR) this.emit(outputs.signal[vo][1], accR, bipolar)
      }

      if (both) this.mirror(vo, n)

      // Where this voice ended the block, for the front panel
      this.vIndex[vo] = this.ibuf[_BLOCK_ - 1]
    }

    // One ramp for the whole block, whatever the voices did
    if (from) {
      this.fadePos = start + _BLOCK_ * step
      if (1 <= this.fadePos) {
        this.fadePos  = 1
        this.fadeFrom = null
      }
    }
  }
}
