// Signal Scope: a live trace of a control signal, small enough to sit on a
// compound's face.  Where the Oscilloscope captures audio and triggers on a
// level, this one is clocked: `gate` is the signal's own clock (a SyncPhase
// gate, say), the window is `cycles` of it, and the sweep is aligned to it --
// so the trace is stable and its time base follows the rate, whatever the
// tempo or division.  Unwired, it free-runs over `time` seconds instead.
//
// The window is swept in place, not scrolled: columns left of the cursor were
// written this sweep, those right of it during the previous one, which is what
// lets the UI dim the older half and mark the current value at the cursor.
//
// One ring per voice but ONE clock for all of them, so a poly domain reads as
// several traces over a single window.  Per-voice clocks would put voices that
// started at different times at different places in the window -- the same
// signal drawn twice, offset, which is exactly the mess to avoid.
//
// State payload (f32): [current voice, cycles, points, cursor] then, per voice,
// [live, ...points].  Self-describing, so a face element needs nothing from the
// config -- and the rings are views into it, so update() only stamps the flags.

const POINTS  = 128
const MIN_PER = 4       // Shortest measurable clock period, in samples

export default class SignalScope {
  constructor(ctx) {
    const voices = ctx.voices.length

    this.voices  = voices
    this.stride  = POINTS + 1
    this.maxPer  = 8 * ctx.rate
    this.nCycles = 1
    this.showAll = true

    this.out    = new Float32Array(4 + voices * this.stride)
    this.outBuf = new Uint8Array(this.out.buffer)
    this.rings  = new Array(voices)
    for (let vo = 0; vo < voices; vo++)
      this.rings[vo] = this.out.subarray(this._base(vo) + 1,
        this._base(vo) + 1 + POINTS)

    this.cols   = new Int32Array(_BLOCK_)   // column each sample lands in
    this.defPer = 0.5 * ctx.rate            // until a clock has been measured
    this.reset()
  }


  static get config() {
    return {
      name:   'Scope',
      cat:    'display',
      sink:   true,
      width:  3,
      height: 2,
      resize: {minX: 3, minY: 2, maxX: 16, maxY: 16},

      inputs: {
        signal: {type: 'signal'},
        gate:   {type: 'signal'},

        cycles: {
          type:    'scalar',
          scale:   'linear',
          min:     1,
          max:     32,
          step:    1,
          default: 8,
          help:    'Window length, in clock cycles',
        },

        time: {
          type:    'scalar',
          scale:   'log',
          min:     0.05,
          max:     8,
          default: 2,
          format:  'duration',
          help:    'Window length when no clock is wired',
        },

        show: {type: 'enum', choices: ['all', 'current']},
      },

      state: {trace: {points: POINTS}},

      // Edge-anchored, so a resize works: the trace stretches between all four
      // edges and takes the slack, while the controls keep their size on the
      // bottom edge -- the select at the right, the knobs at the left.
      ui: [
        {state: 'trace',  ui: 'scope',  l: 0,   r: 0,    t: 0,   b: 0.62},
        {input: 'cycles', ui: 'knob',   l: 0,   b: 0.03, w: 0.9, h: 0.55},
        {input: 'time',   ui: 'knob',   l: 0.9, b: 0.03, w: 0.9, h: 0.55,
          format: 'duration'},
        {input: 'show',   ui: 'select', r: 0,   b: 0.15, w: 1.1, h: 0.28},
      ]
    }
  }


  _base(vo) {return 4 + vo * this.stride}


  reset() {
    for (const ring of this.rings) ring.fill(0)
    this.period   = this.defPer
    this.since    = 0     // samples since the cycle began
    this.cycle    = 0     // which cycle of the window is being written
    this.cursor   = 0
    this.lastGate = 0
  }


  update(config, ctx) {
    const out = this.out

    out[0] = ctx.lastVoice
    out[1] = this.nCycles
    out[2] = POINTS
    out[3] = this.cursor

    for (let vo = 0; vo < this.voices; vo++)
      out[this._base(vo)] = vo < ctx.voices.length &&
        ctx.voices[vo].active && (this.showAll || vo == ctx.lastVoice) ? 1 : 0

    ctx.update(config.state.trace._index, this.outBuf)
  }


  // The voice whose gate drives the window: the sounding one where it still is,
  // else whichever is left.  -1 when the domain is silent.
  _clockVoice(ctx) {
    const voices = ctx.voices
    if (voices[ctx.lastVoice]?.active) return ctx.lastVoice

    for (let vo = 0; vo < voices.length; vo++)
      if (voices[vo].active) return vo

    return -1
  }


  process(inputs, outputs, ctx) {
    const clock = this._clockVoice(ctx)
    if (clock < 0) return

    // An unwired clock free-runs the sweep over `time` as a single cycle
    const synced = !!inputs.gate.connected
    const nCyc   = synced ? Math.max(1, Math.round(inputs.cycles[clock])) : 1
    const cols   = this.cols
    const scale  = POINTS / nCyc
    const gate   = inputs.gate[clock]

    this.showAll = inputs.show != 'current'
    this.nCycles = nCyc

    let per   = synced ? this.period : inputs.time[clock] * ctx.rate
    let since = this.since
    let cyc   = this.cycle
    let lt    = this.lastGate
    let inv   = 1 / per

    if (nCyc <= cyc) cyc = 0     // `cycles` was turned down under us

    for (let s = 0; s < _BLOCK_; s++) {
      const g = gate[s]

      if (synced ? (0 < g && lt <= 0) : per <= since) {
        // Measure the clock from the edge that starts each cycle
        if (synced && MIN_PER <= since && since <= this.maxPer) {
          per = since
          inv = 1 / per
        }

        since = 0
        if (nCyc <= ++cyc) cyc = 0
      }

      lt = g

      const frac = since * inv
      let col    = (cyc + (frac < 1 ? frac : 1)) * scale | 0
      if (POINTS <= col) col = POINTS - 1
      cols[s] = col
      since++
    }

    if (synced) this.period = per
    this.since    = since
    this.cycle    = cyc
    this.lastGate = lt
    this.cursor   = cols[_BLOCK_ - 1]

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const sig  = inputs.signal[vo]
      const ring = this.rings[vo]

      for (let s = 0; s < _BLOCK_; s++) ring[cols[s]] = sig[s]
    }
  }
}
