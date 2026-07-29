import WaveTable from '../algo/WaveTable.js'

// Wavetable oscillator: the signal-generation half of an oscillator, like
// Waveshaper, but reading a stack of band-limited single-cycle frames instead
// of an analytic waveform.  Reads a stereo phase bus (0..1 per voice/channel)
// from PhaseGen or SyncPhase; the phase increment is derived from that signal,
// which is what picks the band-limited level (see WaveTable.js).
//
// `index` sweeps the frame stack and interpolates between neighbours.  Unison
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
// `table` holds an embedded copy for one loaded from elsewhere.  Either way
// the samples reach this side as `_levels`, a pyramid built by MediaResolve on
// the main thread -- see onEdit.

// Unison stacks are odd so they keep a centre voice, and the knob selects one
// of them by index rather than a free count
export const UNISON = [1, 3, 5, 7, 15, 31, 63]

const MAX   = UNISON[UNISON.length - 1]
const FADE  = 0.01   // seconds to crossfade a table swap
const pWrap = p => p - Math.floor(p)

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

    // Cached unison layout per voice, rebuilt when a control moves
    this.uni = Array.from({length: nv}, () => ({
      n:     0,
      ratio: new Float64Array(MAX),
      off:   new Float64Array(MAX),
      gl:    new Float64Array(MAX),
      gr:    new Float64Array(MAX),
    }))

    this.table    = WaveTable.default()
    this.curIndex = 0
    this.lastSent = -1

    // Swapping tables mid-note steps the waveform, so the old one is held and
    // crossfaded out.  fadePos runs 0..1 across the whole block set, not per
    // voice, since the swap is global.
    this.fadeFrom = null
    this.fadePos  = 1
    this.fadeStep = 1 / Math.max(1, ctx.rate * FADE)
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
          help:    'Wavetable index; interpolates between frames',
        },

        unison: {
          type:    'scalar',
          scale:   'linear',
          min:     0,
          max:     UNISON.length - 1,
          step:    1,
          default: 0,
          help:    `Detuned copies per channel: ${UNISON.join(', ')}`,
        },

        detune: {
          type:    'scalar',
          scale:   'linear',
          min:     0,
          max:     100,
          default: 10,
          help:    'Unison detune in cents',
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
          help:    'Unison stereo spread',
        },

        phspread: {
          type:    'scalar',
          scale:   'linear',
          min:     0,
          max:     1,
          default: 0,
          help:    'Unison phase spread',
        },

        bipolar: {type: 'scalar', min: 0, max: 1, default: 1},
        smooth:  {type: 'scalar', min: 0, max: 1, default: 1},
      },

      outputs: {signal: {type: 'audio'}},

      // Named `wave`, not `index`: a compound face resolves a ref against
      // inputs before state, so it would collide with the index input
      state:   {wave: {}},

      // src/name identify a media-library table; the samples are fetched from
      // it and pushed separately, so nothing large is persisted
      data: {src: null, name: 'default', frameSize: 2048, table: null},

      ui: [
        {state: 'wave', ui: 'wavetable', media: ['wavetable'],
          l: 0, t: 0, w: 4, h: 1.6},

        {input: 'index',  ui: 'knob', l: 0, t: 1.65, w: 0.8, h: 0.85},
        {input: 'unison', ui: 'knob', format: 'unison',
          l: 0.8, t: 1.65, w: 0.8, h: 0.85},
        {input: 'detune', ui: 'knob', format: 'int',
          l: 1.6, t: 1.65, w: 0.8, h: 0.85},
        {input: 'width', ui: 'knob', format: 'percent',
          l: 2.4, t: 1.65, w: 0.8, h: 0.85},
        {input: 'phspread', ui: 'knob', label: 'phase', format: 'percent',
          l: 3.2, t: 1.65, w: 0.8, h: 0.85},

        {input: 'spread',  ui: 'select', l: 0, t: 2.55, w: 1.8, h: 0.4},
        {input: 'bipolar', ui: 'button', icon: 'Bipolar',
          l: 1.9, t: 2.55, w: 1, h: 0.4},
        {input: 'smooth',  ui: 'button', icon: 'Smooth',
          l: 2.95, t: 2.55, w: 1, h: 0.4},
      ]
    }
  }


  reset() {
    this.lastPhase.fill(0)
    this.lastDt.fill(0)
    this.lastGate.fill(0)
    this.uphase.fill(0)
    this.fadeFrom = null
    this.fadePos  = 1
    for (const l of this.uni) l.n = 0
  }


  // config.data changed.  The samples arrive as a prebuilt pyramid (_levels)
  // pushed by MediaResolve -- decoding and building here would stall the audio
  // thread for tens of milliseconds, which is a dropout.  No levels yet means
  // the built-in default, which is also what plays until they arrive.
  onEdit(config) {
    const data = config.data || {}
    let next   = WaveTable.default()

    try {
      if (data._levels)
        next = WaveTable.fromLevels(data._levels, data._size || 2048)

    } catch (e) {
      console.log(`Wavetable: bad table data (${e.message})`)
    }

    if (next === this.table) return

    this.fadeFrom = this.table
    this.fadePos  = 0
    this.table    = next
  }


  update(config, ctx) {
    if (this.curIndex != this.lastSent) {
      this.lastSent = this.curIndex
      ctx.update(config.state.wave._index, this.curIndex)
    }
  }


  // Detune in cents for unison voice u of n.  t runs -1..1 across the stack.
  cents(mode, u, n, d) {
    const t = n < 2 ? 0 : 2 * u / (n - 1) - 1

    switch (mode) {
    case 'center': return d * t * Math.abs(t)   // clustered near the centre
    case 'random': return d * RND[u]
    case 'octave': return 1200 * Math.ceil(u / 2) * (u & 1 ? 1 : -1) + d * t
    case 'fifth':  return 1200 * (u >> 1) + (u & 1 ? 700 : 0) + d * t
    default:       return d * t                 // 'even'
    }
  }


  // Unison layout, recomputed only when a control moves
  layout(vo, n, d, mode, width, psp) {
    const l = this.uni[vo]

    if (l.n == n && l.d == d && l.mode == mode && l.width == width &&
        l.psp == psp) return l

    Object.assign(l, {n, d, mode, width, psp})
    const gain = 1 / Math.sqrt(n)
    const rank = Math.max(1, Math.floor(n / 2))

    for (let u = 0; u < n; u++) {
      l.ratio[u] = Math.pow(2, this.cents(mode, u, n, d) / 1200)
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

    return l
  }


  process(inputs, outputs, ctx) {
    const wt   = this.table
    const mode = inputs.spread
    let shown  = false

    // Table being crossfaded out, if any.  Every voice walks the same ramp,
    // so it is read from the block's start position and advanced once at the
    // end.
    const from  = this.fadePos < 1 ? this.fadeFrom : null
    const start = this.fadePos
    const step  = this.fadeStep

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const level = Math.round(inputs.unison[vo])
      const n = UNISON[Math.max(0, Math.min(UNISON.length - 1, level))]
      const bipolar = 0 < inputs.bipolar[vo]
      const smooth  = 0 < inputs.smooth[vo]
      const lay     = this.layout(vo, n, inputs.detune[vo], mode,
        inputs.width[vo], inputs.phspread[vo])

      const index = inputs.index[vo]
      const pm    = inputs.pm[vo]
      const phase = inputs.phase[vo]

      // Gate edges once per voice, ahead of the per-channel passes
      const gate = inputs.gate[vo]
      let lg     = this.lastGate[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        this.gbuf[s] = 0 < gate[s] && lg <= 0 ? 1 : 0
        lg = gate[s]
      }

      this.lastGate[vo] = lg

      for (let ch = 0; ch < _CHS_; ch++) {
        const pch = phase[ch]
        const out = outputs.signal[vo][ch]
        const pi  = vo * _CHS_ + ch
        let lp    = this.lastPhase[pi]
        let held  = this.lastDt[pi]
        let maxDt = 0

        // Increments first: the block's largest picks the band-limited level.
        // At a restart the difference isn't a rate at all -- hold the last one
        // and resync the unison stack there.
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
        out.fill(0)

        for (let u = 0; u < n; u++) {
          const ratio = lay.ratio[u]
          const off   = lay.off[u]
          const g     = (ch & 1) ? lay.gr[u] : lay.gl[u]
          const lvl   = smooth ? wt.level(maxDt * ratio) : 0
          const olvl  = from && smooth ? from.level(maxDt * ratio) : 0
          const ui    = pi * MAX + u
          let uph     = this.uphase[ui]

          for (let s = 0; s < _BLOCK_; s++) {
            if (this.rst[s]) uph = this.pbuf[s]
            else uph = pWrap(uph + this.dbuf[s] * ratio)

            // Ordered so a NaN index clamps to 0 rather than reaching the
            // output buffer
            const raw = index[s]
            const idx = 0 < raw ? (1 < raw ? 1 : raw) : 0
            const ph  = pWrap(uph + off)
            let v     = wt.read(idx, ph, lvl)

            if (from) {
              const f = start + s * step
              const a = from.read(idx, ph, olvl)
              v = f < 1 ? a + (v - a) * f : v
            }

            out[s] += v * g
          }

          this.uphase[ui] = uph
        }

        if (!bipolar)
          for (let s = 0; s < _BLOCK_; s++) out[s] = out[s] * 0.5 + 0.5
      }

      // Show the first active voice's index on the front panel
      if (!shown) {
        shown = true
        const idx = index[_BLOCK_ - 1]
        this.curIndex = 0 < idx ? (1 < idx ? 1 : idx) : 0
      }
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
