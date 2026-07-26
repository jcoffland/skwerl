// Waveshaper: the signal-generation half of an oscillator.  Reads a stereo
// phase bus (0..1 per voice/channel) and shapes it into audio.  The polyBLEP
// increment is derived from the phase signal itself, so no freq input is
// needed.  Pair with a phase producer (PhaseGen, SyncPhase).

const TAU = Math.PI * 2
const WAVETABLE_SIZE = 2048
const SIGNAL_SIZE    = 1024
const pWrap = p => p - Math.floor(p)

export default class Waveshaper {
  constructor(ctx) {
    this.lastPhase = new Float64Array(ctx.voices.length * _CHS_) // prev phase

    // Placeholder wavetable -- populated externally
    this.wavetable = new Float32Array(WAVETABLE_SIZE)

    // Signal visualization buffer
    this.signal   = new Float32Array(SIGNAL_SIZE)
    this.sigBytes = new Uint8Array(this.signal.buffer)

    // Cached state for change detection
    this.lastMode    = null
    this.lastBipolar = -1
    this.lastPw      = -1
    this.lastSmooth  = null
  }


  static get config() {
    return {
      name:   'Waveshaper',
      cat:    'oscillator',
      width:  2,
      height: 2,
      inputs: {
        phase: {type: 'audio'},
        pm:    {type: 'signal'},

        pw: {
          type:    'scalar',
          scale:   'linear',
          min:     0.01,
          max:     0.99,
          default: 0.5,
          help:    'Pulse width',
        },

        bipolar: {type: 'scalar', min: 0, max: 1, default: 1},
        smooth:  {type: 'scalar', min: 0, max: 1, default: 1},

        mode: {
          type:    'enum',
          choices: ['sine', 'triangle', 'saw', 'square', 'wavetable'],
        },
      },

      outputs: {signal: {type: 'audio'}},
      state:   {wave: {}},

      ui: [
        {state: 'wave', ui: 'sigplot', l: 0, t: 0, w: 1.5, h: 1.5},
        {input: 'mode', ui: 'select', l: 0.25, t: 1.65, w: 1, h: 0.25},
        {input: 'smooth',  ui: 'button', icon: 'Smooth',  l: 1.5, t: 0, w: 0.5, h: 0.4},
        {input: 'bipolar', ui: 'button', icon: 'Bipolar', l: 1.5, t: 0.45, w: 0.5, h: 0.4},
        {input: 'pw', ui: 'knob', label: 'width', l: 1.5, t: 0.9, w: 0.5, h: 0.6},
      ]
    }
  }


  reset() {this.lastPhase.fill(0)}


  update(config, ctx) {
    const mode   = this.currentMode
    const bp     = this.currentBipolar
    const pw     = this.currentPw
    const smooth = this.currentSmooth

    if (this.lastMode != mode || this.lastBipolar != bp || this.lastPw != pw ||
        this.lastSmooth != smooth) {
      this.lastMode    = mode
      this.lastBipolar = bp
      this.lastPw      = pw
      this.lastSmooth  = smooth

      const step = 1 / (SIGNAL_SIZE - 1)
      for (let i = 0; i < SIGNAL_SIZE; i++)
        this.signal[i] = this.sample(mode, i * step, bp, pw, smooth, step)

      ctx.update(config.state.wave._index, this.sigBytes)
    }
  }


  _sample(mode, phase, width, smooth, dt) {
    switch (mode) {
    case 'sine':     return Math.sin(phase * TAU)
    case 'triangle': return 1 - 4 * Math.abs(phase - 0.5)


    case 'saw': {
      let out = 2 * phase - 1
      if (smooth) out -= polyBlep(phase, dt)
      return out
    }

    case 'square': {
      let out = phase < width ? -1 : 1

      if (smooth) {
        out -= polyBlep(phase, dt)
        out += polyBlep(pWrap(phase - width + 1), dt)
      }

      return out
    }

    case 'wavetable':
      const pos  = phase * WAVETABLE_SIZE
      const idx  = pos | 0
      const frac = pos - idx
      const wt   = this.wavetable

      return wt[idx & (WAVETABLE_SIZE - 1)] * (1 - frac) +
        wt[(idx + 1) & (WAVETABLE_SIZE - 1)] * frac
    }
  }


  sample(mode, phase, bipolar, width, smooth, dt) {
    const s = this._sample(mode, phase, width, smooth, dt)
    return bipolar ? s : (s * 0.5 + 0.5)
  }


  process(inputs, outputs, ctx) {
    const mode = inputs.mode

    // Cache for update() change detection
    this.currentMode    = mode
    this.currentBipolar = 0 < inputs.bipolar[0]
    this.currentPw      = inputs.pw[0]
    this.currentSmooth  = 0 < inputs.smooth[0]

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const bipolar = 0 < inputs.bipolar[vo]
      const pw      = inputs.pw[vo]
      const smooth  = 0 < inputs.smooth[vo]
      const phase   = inputs.phase[vo]

      for (let ch = 0; ch < _CHS_; ch++) {
        const pch = phase[ch]
        const out = outputs.signal[vo][ch]
        let lp    = this.lastPhase[vo * _CHS_ + ch]

        for (let s = 0; s < _BLOCK_; s++) {
          const p  = pWrap(pch[s] + inputs.pm[vo][s])
          const dt = pWrap(p - lp)
          lp       = p
          out[s]   = this.sample(mode, p, bipolar, pw, smooth, dt)
        }

        this.lastPhase[vo * _CHS_ + ch] = lp
      }
    }
  }
}


// PolyBLEP residual for antialiased discontinuities
function polyBlep(t, dt) {
  if (dt <= 0) return 0

  if (t < dt) {
    const n = t / dt
    return n + n - n * n - 1
  }

  if (1 - dt < t) {
    const n = (t - 1) / dt
    return n * n + n + n + 1
  }

  return 0
}
