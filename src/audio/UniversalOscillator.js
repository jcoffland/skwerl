// Universal Oscillator Component
// Signal source with local modulation and global engine timing.
// Supports free-running, tempo sync, trigger reset, FM/PM,
// PolyBLEP antialiasing, and wavetable modes.

const TAU = Math.PI * 2
const WAVETABLE_SIZE = 2048
const SIGNAL_SIZE    = 1024
const pWrap = p => p - Math.floor(p)

export default class UniversalOscillator {
  constructor(ctx) {
    this.phase    = new Float64Array(ctx.voices.length)  // Internal phase per voice
    this.lastTrig = new Float32Array(ctx.voices.length)  // Previous trigger sample
    this.lastSync = new Float64Array(ctx.voices.length)  // Previous global phase

    this.smoothStereo = new Float64Array(ctx.voices.length) // Smoothed stereo offset

    // Placeholder wavetable — populated externally
    this.wavetable = new Float32Array(WAVETABLE_SIZE)

    // Signal visualization buffer
    this.signal   = new Float32Array(SIGNAL_SIZE)
    this.sigBytes = new Uint8Array(this.signal.buffer)

    // Cached state for change detection
    this.lastMode    = null
    this.lastBipolar = -1
    this.lastPw      = -1
    this.lastBlepOn  = null

    // ~5ms smoothing time constant
    this.smoothCoef = 1 - Math.exp(-ctx.invRate / 0.005)
  }


  static get config() {
    return {
      name:   'Osc',
      cat:    'oscillator',
      width:  4,
      height: 3,
      inputs: {
        freq: {},

        // Tempo sync ratio (0 = free-run, >0 = multiplier of global phase)
        sync: {
          type:    'scalar',
          scale:   'linear',
          min:     0,
          max:     64,
          default: 0,
        },

        trigger: {type: 'signal'},

        // L/R channel phase offset [-1, 1]
        stereo: {
          type:    'scalar',
          scale:   'linear',
          min:     -1,
          max:     1,
          default: 0,
        },

        pw: {
          type:    'scalar',
          scale:   'linear',
          min:     0.01,
          max:     0.99,
          default: 0.5,
        },

        fm: {type: 'signal'},

        // 0 = linear FM, 1 = exponential FM
        fmMode: {
          type:    'scalar',
          scale:   'linear',
          min:     0,
          max:     1,
          default: 0,
        },

        pm: {type: 'signal'},

        bipolar: {
          type:    'scalar',
          min:     0,
          max:     1,
          default: 1,
        },

        smooth: {
          type:    'scalar',
          min:     0,
          max:     1,
          default: 1,
        },

        mode: {
          type:    'enum',
          choices: ['sine', 'triangle', 'saw', 'pulse', 'wavetable'],
        },
      },

      outputs: {audio: {type: 'audio'}},
      state: {signal: {}},

      ui: [
        {
          input:  'sync',
          ui:     'knob',
          x: -2, y: 1
        },
        {
          input:  'stereo',
          ui:     'knob',
          format: 'percent',
          x: -1, y: 0
        },
        {
          input:  'pw',
          ui:     'knob',
          x: -1, y: 1
        },
        {
          input:  'fmMode',
          ui:     'knob',
          x: -1, y: 2
        },
        {
          input:  'mode',
          ui:     'select',
          x: 0.1, y: -1
        },
        {
          input:  'smooth',
          ui:     'button',
          icon:   'Smooth',
          x: 1.25, y: -1
        },
        {
          input:  'bipolar',
          ui:     'button',
          icon:   'Bipolar',
          x: 2.1, y: -1
        },
        {
          state: 'signal',
          ui: 'sigplot',
          x: 0, y: 0, w: 2, h: 2
        },
      ]
    }
  }


  reset() {
    this.phase.fill(0)
    this.lastTrig.fill(0)
    this.lastSync.fill(0)
    this.smoothStereo.fill(0)
  }


  update(config, ctx) {
    const mode   = this.currentMode
    const bp     = this.currentBipolar
    const pw     = this.currentPw
    const blepOn = this.currentBlepOn

    if (this.lastMode != mode || this.lastBipolar != bp || this.lastPw != pw ||
        this.lastBlepOn != blepOn) {
      this.lastMode    = mode
      this.lastBipolar = bp
      this.lastPw      = pw
      this.lastBlepOn  = blepOn

      const step = 1 / (SIGNAL_SIZE - 1)
      for (let i = 0; i < SIGNAL_SIZE; i++)
        this.signal[i] = this.sample(mode, i * step, bp, pw, blepOn, step)

      ctx.update(config.state.signal._index, this.sigBytes)
    }
  }


  _sample(mode, phase, width, blepOn, dt) {
    switch (mode) {
    case 'sine':     return Math.sin(phase * TAU)
    case 'triangle': return 1 - 4 * Math.abs(phase - 0.5)


    case 'saw': {
      let out = 2 * phase - 1
      if (blepOn) out -= polyBlep(phase, dt)
      return out
    }

    case 'pulse': {
      let out = phase < width ? -1 : 1

      if (blepOn) {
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


  sample(mode, phase, bipolar, width, blepOn, dt) {
    const s = this._sample(mode, phase, width, blepOn, dt)
    return bipolar ? s : (s * 0.5 + 0.5)
  }


  process(inputs, outputs, ctx) {
    const mode = inputs.mode

    // Cache for update() change detection
    this.currentMode    = mode
    this.currentBipolar = 0 < inputs.bipolar[0]
    this.currentPw      = inputs.pw[0]
    this.currentBlepOn  = 0 < inputs.smooth[0]

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const freq     = inputs.freq[vo]
      const syncR    = inputs.sync[vo]
      const bp       = 0 < inputs.bipolar[vo]
      const stereoTg = inputs.stereo[vo] * 0.5 // Target stereo offset
      const pw       = inputs.pw[vo]
      const fmMode   = inputs.fmMode[vo]
      const blepOn   = 0 < inputs.smooth[vo]

      let ph = this.phase[vo]
      let lt = this.lastTrig[vo]
      let ls = this.lastSync[vo]
      let ss = this.smoothStereo[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        const trig = inputs.trigger[vo][s]

        // Edge detect: phase reset on ≤0 → >0
        if (0 < trig && lt <= 0) ph = 0
        lt = trig

        // Compute instantaneous frequency with FM
        const fmSig = inputs.fm[vo][s]
        const linFM = freq[s] + fmSig
        const expFM = freq[s] * Math.pow(2, fmSig)
        const instF = linFM + fmMode * (expFM - linFM)

        // Phase increment
        const dp = instF * ctx.invRate

        // Tempo sync: blend toward global phase * ratio
        if (0 < syncR) {
          const gp     = ctx.phase[s]
          const gpPrev = ls
          ls = gp

          // On global phase wrap, hard-align
          if (gp < gpPrev) ph = pWrap(gp * syncR)
          else             ph += dp

        } else ph += dp

        // Wrap phase to [0, 1)
        ph = pWrap(ph)

        // PM: offset phase for waveform eval
        const pmSig = inputs.pm[vo][s]

        // Smooth stereo offset to avoid clicks
        ss += (stereoTg - ss) * this.smoothCoef

        for (let ch = 0; ch < _CHS_; ch++) {
          // Apply stereo phase offset
          const chOff = (ch & 1) ? -ss : ss
          let p = pWrap(ph + pmSig + chOff)
          if (p < 0) p += 1

          const out = this.sample(mode, p, bp, pw, blepOn, dp)
          outputs.audio[vo][ch][s] = out
        }
      }

      this.phase[vo]        = ph
      this.lastTrig[vo]     = lt
      this.lastSync[vo]     = ls
      this.smoothStereo[vo] = ss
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
