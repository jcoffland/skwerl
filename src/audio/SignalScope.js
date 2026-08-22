// Signal Scope: a live trace of a control signal, small enough to sit on a
// compound's face.  Where the Oscilloscope captures audio and triggers on a
// level, this one is clocked: `gate` is the signal's own clock (a SyncPhase
// gate, say), the window is `cycles` of it, and the sweep is aligned to it --
// so the trace is stable and its time base follows the rate, whatever the
// tempo or division.  Unwired, it free-runs over `time` seconds instead.
//
// `phase` is the third and best clock, and the one that shows a WAVEFORM.  Wire
// an oscillator's phase bus and the sweep IS the phase: one cycle fills the
// window exactly, at any frequency, with no period to measure and no level to
// trigger on.  That makes seeing a single cycle -- what the harmonics of a sub
// actually add up to, whether their phases are lined up -- a matter of wiring
// rather than of chasing a trigger.  A phase bus is per voice, so every note
// draws its own cycle in its own frame; a level trigger can never do that.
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
// A column no voice has written yet holds NaN, not 0, and the plot leaves a gap
// there rather than drawing it.  Zero would be a lie -- a flat line reads as
// "the signal was 0" -- and it matters most when a voice restarts: what is in
// its ring then belongs to a previous note, and is not this one's past.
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
    this.show    = 'all'   // which voices the trace draws

    this.out    = new Float32Array(4 + voices * this.stride)
    this.outBuf = new Uint8Array(this.out.buffer)
    this.rings  = new Array(voices)
    for (let vo = 0; vo < voices; vo++)
      this.rings[vo] = this.out.subarray(this._base(vo) + 1,
        this._base(vo) + 1 + POINTS)

    this.cols   = new Int32Array(_BLOCK_)   // column each sample lands in
    this.defPer = 0.5 * ctx.rate            // until a clock has been measured
    this.wasOn  = new Uint8Array(voices)    // to catch a voice starting

    // The phase sweep runs per voice, since a phase bus does
    this.pphase = new Float32Array(voices)
    this.pcycle = new Int32Array(voices)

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
        // Takes an oscillator's phase bus.  Declared `signal`, so an audio
        // phase bus arrives as its left channel -- the two differ only by
        // PhaseGen's stereo offset, and indexing by one of them is the point.
        phase:  {type: 'signal'},

        cycles: {
          type:    'scalar',
          scale:   'linear',
          min:     1,
          max:     32,
          step:    1,
          default: 8,
          help:    'Window length, in clock or phase cycles',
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

        // The window is +/-1, which is what a control signal usually is.  This
        // is the display gain for one that is not -- a frequency ratio, a
        // note number -- so it fits rather than pinning to the rails.  True
        // geometric, so unity sits at the middle of the knob's travel.
        scale: {
          type:    'scalar',
          scale:   'ratio',
          min:     0.01,
          max:     100,
          default: 1,
          rest:    1,     // a multiplier rests at unity, not at its floor
          help:    'Display gain, for a signal that is not +/-1',
        },

        show: {type: 'enum', choices: ['all', 'current', 'stack']},
      },

      state: {trace: {points: POINTS}},

      // Edge-anchored, so a resize works: the trace stretches between all four
      // edges and takes the slack, while the knobs keep their size along the
      // bottom edge.  Three of them fill that edge at 3 cells wide, so the
      // select moves up into the trace's top corner -- the only place left, and
      // it stays out of the way of a signal that is mostly centred.
      ui: [
        {state: 'trace',  ui: 'scope',  l: 0,   r: 0,    t: 0,   b: 0.62},
        {input: 'cycles', ui: 'knob',   l: 0,   b: 0.03, w: 0.6, h: 0.55},
        {input: 'time',   ui: 'knob',   l: 0.6, b: 0.03, w: 0.6, h: 0.55},
        {input: 'scale',  ui: 'knob',   l: 1.2, b: 0.03, w: 0.6, h: 0.55},
        {input: 'show',   ui: 'select', r: 0.04, b: 0.03, w: 1.0, h: 0.55},
      ]
    }
  }


  _base(vo) {return 4 + vo * this.stride}


  reset() {
    for (const ring of this.rings) ring.fill(NaN)
    this.wasOn.fill(0)
    this.pphase.fill(0)
    this.pcycle.fill(0)
    this.period   = this.defPer
    this.since    = 0     // samples since the cycle began
    this.cycle    = 0     // which cycle of the window is being written
    this.cursor   = 0
    this.lastGate = 0
  }


  // Which voices the trace draws.  `stack` is the one that makes a Voice Stack
  // legible: the newest note's copies are exactly what you want side by side,
  // and every other note's are what gets in the way.  Without a stack it is the
  // same as `current`.
  _shown(vo, cur, group, stack) {
    switch (this.show) {
    case 'current': return vo == cur
    case 'stack':   return ((vo / stack) | 0) == group
    default:        return true
    }
  }


  update(config, ctx) {
    const out   = this.out
    const cur   = ctx.lastVoice
    const stack = 1 < ctx.stack ? ctx.stack : 1
    const group = (cur / stack) | 0

    out[0] = cur
    out[1] = this.nCycles
    out[2] = POINTS
    out[3] = this.cursor

    for (let vo = 0; vo < this.voices; vo++)
      out[this._base(vo)] = vo < ctx.voices.length &&
        ctx.voices[vo].active && this._shown(vo, cur, group, stack) ? 1 : 0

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


  // The clocked sweep: one window for every voice, measured from the gate of
  // the one driving it, or free-running over `time` when nothing is wired.
  _clockCols(inputs, ctx, clock, synced, nCyc, scale) {
    const cols = this.cols
    const gate = inputs.gate[clock]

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
  }


  // The phase sweep, for one voice: the column IS the phase, so there is no
  // period to measure and nothing to trigger on, and the window holds exactly
  // `nCyc` cycles however fast the oscillator runs.  A wrap counts a cycle --
  // half a turn backwards, so jitter does not, the same test every reader of a
  // phase bus uses (see Wavetable.increments).
  _phaseCols(ph, vo, nCyc, scale) {
    const cols = this.cols
    let last   = this.pphase[vo]
    let cyc    = this.pcycle[vo]

    if (nCyc <= cyc) cyc = 0

    for (let s = 0; s < _BLOCK_; s++) {
      const p = ph[s] - Math.floor(ph[s])
      if (p - last < -0.5 && nCyc <= ++cyc) cyc = 0
      last = p

      let col = (cyc + p) * scale | 0
      if (POINTS <= col) col = POINTS - 1
      cols[s] = col
    }

    this.pphase[vo] = last
    this.pcycle[vo] = cyc
  }


  process(inputs, outputs, ctx) {
    const clock = this._clockVoice(ctx)
    if (clock < 0) return

    // Which clock the sweep runs on.  A phase bus wins: it is the only one that
    // says where in a cycle every sample is, rather than only where one began.
    const swept  = !!inputs.phase.connected
    const synced = !swept && !!inputs.gate.connected
    // An unwired clock free-runs the sweep over `time` as a single cycle
    const nCyc   = swept || synced
      ? Math.max(1, Math.round(inputs.cycles[clock])) : 1
    const cols   = this.cols
    const scale  = POINTS / nCyc

    this.show    = inputs.show ?? 'all'
    this.nCycles = nCyc

    if (!swept) {
      this._clockCols(inputs, ctx, clock, synced, nCyc, scale)
      this.cursor = cols[_BLOCK_ - 1]
    }

    // The rings hold what is DRAWN, so the display gain goes in here: the plot
    // clamps to +/-1 and nothing downstream knows about `scale`.  The value it
    // prints at the cursor is therefore the scaled one too, which is what the
    // trace is showing.
    const gain = inputs.scale[clock]

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) {this.wasOn[vo] = 0; continue}

      const ring = this.rings[vo]

      // A voice that has just started has no past.  Whatever its ring holds is
      // a previous note's window, and drawing it as this one's history is the
      // one thing worse than drawing nothing.  Its sweep starts over with it --
      // a stale cycle count would put the note's first window a cycle along.
      if (!this.wasOn[vo]) {
        ring.fill(NaN)
        this.wasOn[vo] = 1
        this.pphase[vo] = 0
        this.pcycle[vo] = 0
      }

      // Every voice sweeps its own phase, so the columns are this voice's
      if (swept) {
        this._phaseCols(inputs.phase[vo], vo, nCyc, scale)
        if (vo == clock) this.cursor = cols[_BLOCK_ - 1]
      }

      const sig = inputs.signal[vo]
      for (let s = 0; s < _BLOCK_; s++) ring[cols[s]] = sig[s] * gain
    }
  }
}
