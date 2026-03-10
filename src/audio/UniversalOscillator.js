// Universal Oscillator Component
// Signal source with local modulation and global engine timing.
// Supports free-running, tempo sync, trigger reset, FM/PM,
// PolyBLEP antialiasing, and wavetable modes.

const TAU = Math.PI * 2
const WAVETABLE_SIZE = 2048


export default class UniversalOscillator {
  constructor(ctx) {
    this.phase    = new Float64Array(ctx.voices)  // Internal phase per voice
    this.lastTrig = new Float32Array(ctx.voices)  // Previous trigger sample
    this.lastSync = new Float64Array(ctx.voices)  // Previous global phase

    this.smoothStereo = new Float64Array(ctx.voices) // Smoothed stereo offset

    // Placeholder wavetable — populated externally
    this.wavetable = new Float32Array(WAVETABLE_SIZE)

    // Signal visualization buffer
    this.signal   = new Float32Array(1024)
    this.sigBytes = new Uint8Array(this.signal.buffer)

    // Cached state for change detection
    this.lastMode    = null
    this.lastBipolar = -1
    this.lastPw      = -1
  }


  static get config() {
    return {
      name:   'Osc',
      width:  4,
      height: 3,
      inputs: {
        mode: {
          type:    'enum',
          choices: ['sine', 'triangle', 'saw', 'pulse', 'wavetable'],
        },

        freq: {
          type:    'scalar',
          scale:   'log',
          min:     0.01,
          max:     32000,
          default: 440,
        },

        // Tempo sync ratio (0 = free-run, >0 = multiplier of global phase)
        sync: {
          type:    'scalar',
          scale:   'linear',
          min:     0,
          max:     64,
          default: 0,
        },

        trigger: {type: 'signal'},

        bipolar: {
          type:    'scalar',
          min:     0,
          max:     1,
          default: 1,
        },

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

        smooth: {
          type:    'scalar',
          min:     0,
          max:     1,
          default: 1,
        },
      },

      outputs: {
        audio: {type: 'audio'},
      },

      state: {signal: {ui: 'sigplot'}},

      ui: [
        {state: 'signal',  ui: 'sigplot', x: 0, y: 0, w: 2, h: 2},
        {input: 'freq',    ui: 'knob',    x: -2, y: 0, format: 'freq'},
        {input: 'sync',    ui: 'knob',    x: -2, y: 1},
        {input: 'stereo',  ui: 'knob',    x: -1, y: 2},
        {input: 'pw',      ui: 'knob',    x: -1, y: 0},
        {input: 'fmMode',  ui: 'knob',    x: -1, y: 1},
        {input: 'mode',    ui: 'select',  x: 0.1, y: -1},
        {input: 'smooth',  ui: 'button', icon: 'Smooth',  x: 1.25, y: -1},
        {input: 'bipolar', ui: 'button', icon: 'Bipolar', x: 2.1,  y: -1},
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
    const mode = this.currentMode
    const bp   = this.currentBipolar
    const pw   = this.currentPw

    if (this.lastMode != mode || this.lastBipolar != bp
      || this.lastPw != pw) {
      this.lastMode    = mode
      this.lastBipolar = bp
      this.lastPw      = pw

      for (let i = 0; i < this.signal.length; i++)
        this.signal[i] = this.sample(mode, i / (this.signal.length - 1),
          bp, pw)

      ctx.update(config.state.signal._index, this.sigBytes)
    }
  }


  // Sample a single cycle of the waveform at normalized position p [0, 1]
  sample(mode, p, bp, pw) {
    let out = 0

    if (mode === 'sine')          out = Math.sin(p * TAU)
    else if (mode === 'triangle') out = 4 * Math.abs(p - 0.5) - 1
    else if (mode === 'saw')      out = 2 * p - 1
    else if (mode === 'pulse')    out = p < pw ? 1 : -1
    else if (mode === 'wavetable') {
      const pos  = p * WAVETABLE_SIZE
      const idx  = pos | 0
      const frac = pos - idx
      const wt   = this.wavetable
      out = wt[idx & (WAVETABLE_SIZE - 1)] * (1 - frac)
          + wt[(idx + 1) & (WAVETABLE_SIZE - 1)] * frac
    }

    if (!bp) out = out * 0.5 + 0.5
    return out
  }


  process(inputs, outputs, ctx) {
    const mode      = inputs.mode
    const invRate   = 1 / ctx.rate
    const wt        = this.wavetable
    const wtMask    = WAVETABLE_SIZE - 1

    // ~5ms smoothing time constant
    const smoothCoef = 1 - Math.exp(-invRate / 0.005)

    // Cache for update() change detection
    this.currentMode    = mode
    this.currentBipolar = inputs.bipolar[0] >= 0.5
    this.currentPw      = inputs.pw[0]

    for (let vo = 0; vo < ctx.voices; vo++) {
      const freq     = inputs.freq[vo]
      const syncR    = inputs.sync[vo]
      const bp       = inputs.bipolar[vo] >= 0.5
      const stereoTg = inputs.stereo[vo] * 0.5 // Target stereo offset
      const pw       = inputs.pw[vo]
      const fmMode   = inputs.fmMode[vo]
      const blepOn   = inputs.smooth[vo] >= 0.5

      let ph = this.phase[vo]
      let lt = this.lastTrig[vo]
      let ls = this.lastSync[vo]
      let ss = this.smoothStereo[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        const trig = inputs.trigger[vo][s]

        // Edge detect: phase reset on ≤0 → >0
        if (trig > 0 && lt <= 0) ph = 0
        lt = trig

        // Compute instantaneous frequency with FM
        const fmSig = inputs.fm[vo][s]
        const linFM = freq + fmSig
        const expFM = freq * Math.pow(2, fmSig)
        const instF = linFM + fmMode * (expFM - linFM)

        // Phase increment
        const dp = instF * invRate

        // Tempo sync: blend toward global phase * ratio
        if (syncR > 0) {
          const gp      = ctx.phase[s]
          const target  = (gp * syncR) % 1
          const gpPrev  = ls
          ls = gp

          // On global phase wrap, hard-align
          if (gp < gpPrev) ph = target
          else             ph += dp
        } else {
          ph += dp
        }

        // Wrap phase to [0, 1)
        ph -= Math.floor(ph)

        // PM: offset phase for waveform eval
        const pmSig = inputs.pm[vo][s]

        // Smooth stereo offset to avoid clicks
        ss += (stereoTg - ss) * smoothCoef

        for (let ch = 0; ch < _CHS_; ch++) {
          // Apply stereo offset per channel
          // ch0 gets -offset, ch1 gets +offset
          const chOff = ch <= 0 ? -ss : ss
          let p = (ph + pmSig + chOff) % 1
          if (p < 0) p += 1

          let out = 0

          if (mode === 'sine') {
            out = Math.sin(p * TAU)

          } else if (mode === 'triangle') {
            out = 4 * Math.abs(p - 0.5) - 1

          } else if (mode === 'saw') {
            out = 2 * p - 1
            if (blepOn) out -= polyBlep(p, dp)

          } else if (mode === 'pulse') {
            out = p < pw ? 1 : -1
            if (blepOn) {
              out += polyBlep(p, dp)
              out -= polyBlep((p - pw + 1) % 1, dp)
            }

          } else if (mode === 'wavetable') {
            // Linear interpolation through wavetable
            const pos  = p * WAVETABLE_SIZE
            const idx  = pos | 0
            const frac = pos - idx
            out = wt[idx & wtMask] * (1 - frac)
                + wt[(idx + 1) & wtMask] * frac
          }

          // Unipolar: map [-1,1] → [0,1]
          if (!bp) out = out * 0.5 + 0.5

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

  if (t > 1 - dt) {
    const n = (t - 1) / dt
    return n * n + n + n + 1
  }

  return 0
}
