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
    this.lastSmooth  = null

    // ~5ms smoothing time constant
    this.smoothCoef = 1 - Math.exp(-ctx.invRate / 0.005)
  }


  static get config() {
    return {
      name:   'Osc',
      cat:    'oscillator',
      width:  3,
      height: 2,
      inputs: {
        freq:    {type: 'signal'},
        trigger: {type: 'signal'},
        pm:      {type: 'signal'},
        fm:      {type: 'signal'},

        sync: {
          type:    'scalar',
          scale:   'linear',
          min:     0,
          max:     1,
          default: 0,
          help:    'Tempo sync: 0 free-run, 1 hard sync, (0, 1) offset sync'
        },

        stereo: {
          type:    'scalar',
          scale:   'linear',
          min:     -1,
          max:     1,
          default: 0,
          help:    'L/R channel phase offset [-1, 1]'
        },

        pw: {
          type:    'scalar',
          scale:   'linear',
          min:     0.01,
          max:     0.99,
          default: 0.5,
          help:    'Pulse width',
        },

        fmMode: {
          type:    'scalar',
          scale:   'linear',
          min:     0,
          max:     1,
          default: 0,
          help:    '0 = linear FM, 1 = exponential FM'
        },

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
          choices: ['sine', 'triangle', 'saw', 'square', 'wavetable'],
        },
      },

      outputs: {audio: {type: 'audio'}},
      state:   {signal: {}},

      ui: [
        {
          state:  'signal',
          ui:     'sigplot',
          l: 0, t: 0, w: 1.5, h: 1.5
        },

        {
          input:  'mode',
          ui:     'select',
          l: 0.25, t: 1.65, w: 1, h: 0.25
        },
        {
          input:  'smooth',
          ui:     'button',
          icon:   'Smooth',
          l: 1.5, t: 1.7, w: 0.75, h: 0.25
        },
        {
          input:  'bipolar',
          ui:     'button',
          icon:   'Bipolar',
          l: 2.25, t: 1.7, w: 0.75, h: 0.25
        },

        {
          input:  'sync',
          ui:     'knob',
          l: 1.5, t: 0, w: 0.75, h: 0.75,
        },
        {
          input:  'stereo',
          ui:     'knob',
          format: 'percent',
          l: 1.5, t: 0.85, w: 0.75, h: 0.75,
        },
        {
          input:  'pw',
          ui:     'knob',
          label:  'width',
          l: 2.25, t: 0, w: 0.75, h: 0.75,
        },
        {
          input:  'fmMode',
          ui:     'knob',
          label:  'lin/exp FM',
          l: 2.25, t: 0.85, w: 0.75, h: 0.75,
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

      ctx.update(config.state.signal._index, this.sigBytes)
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

      const freq    = inputs.freq[vo]
      const sync    = inputs.sync[vo]
      const bipolar = 0 < inputs.bipolar[vo]
      const stereo  = inputs.stereo[vo] * 0.5 // Target stereo offset
      const pw      = inputs.pw[vo]
      const fmMode  = inputs.fmMode[vo]
      const smooth  = 0 < inputs.smooth[vo]

      let ph = this.phase[vo]
      let lt = this.lastTrig[vo]
      let ls = this.lastSync[vo]
      let ss = this.smoothStereo[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        const trig = inputs.trigger[vo][s]

        // Edge detect
        if (0 < trig && lt <= 0) ph = 0
        lt = trig

        // Compute instantaneous frequency with FM
        const fmSig = inputs.fm[vo][s]
        const linFM = freq[s] + fmSig
        const expFM = freq[s] * Math.pow(2, fmSig)
        const instF = linFM + fmMode * (expFM - linFM)

        // Phase increment
        const dp = instF * ctx.invRate

        // Sync phase to global tempo
        let phaseJump = 0
        if (0 < sync && ctx.phase[s] < ls) {
          if (smooth) phaseJump = sync - ph - dp
          ph = sync

        } else ph += dp
        ls = pWrap(ctx.phase[s])

        // Phase modulation
        const pm = inputs.pm[vo][s]

        // Smooth stereo offset to avoid clicks
        ss += (stereo - ss) * this.smoothCoef

        for (let ch = 0; ch < _CHS_; ch++) {
          // Apply stereo phase offset
          const chOff = (ch & 1) ? -ss : ss
          let p = pWrap(ph + pm + chOff)

          let out = this.sample(mode, p, bipolar, pw, smooth, dp)

          if (phaseJump) {
            p = pWrap(p - phaseJump)
            const s = this.sample(mode, p, bipolar, pw, smooth, dp)
            out = (out + s) / 2
          }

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
