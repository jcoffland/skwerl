// Waveshaper: the signal-generation half of an oscillator.  Reads a stereo
// phase bus (0..1 per voice/channel) and shapes it into audio.  The polyBLEP
// increment is derived from the phase signal itself, so no freq input is
// needed.  Pair with a phase producer (PhaseGen, SyncPhase).

import VoicePlot from '../engine/VoicePlot.js'


const TAU = Math.PI * 2

// The drawn cycle, which only has to survive a plot a couple of grid cells
// wide -- one per voice now, so it pays for itself sixteen times over
const SIGNAL_SIZE = 256

const pWrap = p => p - Math.floor(p)

export default class Waveshaper {
  constructor(ctx) {
    this.lastPhase = new Float64Array(ctx.voices.length * _CHS_) // prev phase

    // The drawn cycle, per voice: pw and the two switches can be modulated, so
    // voices need not agree on the shape (see VoicePlot)
    this.plot = new VoicePlot(ctx.voices.length, SIGNAL_SIZE, 3)
    this.pars = new Float32Array(3)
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
        },

        bipolar: {type: 'scalar', min: 0, max: 1, default: 1},
        smooth:  {type: 'scalar', min: 0, max: 1, default: 1},

        mode: {
          type:    'enum',
          choices: ['sine', 'triangle', 'saw', 'square'],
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


  update(config, ctx) {
    const ins = this.ins
    if (!ins) return

    // One enum for the whole component, so a change to it is a change to every
    // voice's curve
    if (this.lastMode != ins.mode) {
      this.lastMode = ins.mode
      this.plot.reset()
    }

    const mode = ins.mode
    const step = 1 / (SIGNAL_SIZE - 1)
    const pars = this.pars

    this.plot.update(config, ctx, 'wave',
      vo => {
        pars[0] = ins.bipolar[vo]
        pars[1] = ins.pw[vo]
        pars[2] = ins.smooth[vo]
        return pars
      },

      (curve, vo) => {
        const bp = 0 < ins.bipolar[vo]
        const pw = ins.pw[vo]
        const sm = 0 < ins.smooth[vo]

        for (let i = 0; i < SIGNAL_SIZE; i++)
          curve[i] = this.sample(mode, i * step, bp, pw, sm, step)
      })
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
    }
  }


  sample(mode, phase, bipolar, width, smooth, dt) {
    const s = this._sample(mode, phase, width, smooth, dt)
    return bipolar ? s : (s * 0.5 + 0.5)
  }


  process(inputs, outputs, ctx) {
    const mode = inputs.mode

    // What update() draws from.  The buffers are this component's own, so
    // holding them costs nothing and they read current: the block's transfers
    // have already refilled them by the time an update runs.
    this.ins = inputs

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
          const p = pWrap(pch[s] + inputs.pm[vo][s])

          // The increment, for the polyBLEP.  More than half a cycle of it is
          // not a rate: it is a restart or a hard sync, and taking it as one
          // sizes the residual off a jump -- a saw reset from 0.2 reads 0
          // instead of -1, which is half of full scale in one sample.  Nothing
          // to correct at a jump that was not a band-limited edge anyway, so
          // that sample goes through raw (see Wavetable, which resyncs).
          const step = pWrap(p - lp)
          const dt   = step < 0.5 ? step : 0
          lp         = p
          out[s]     = this.sample(mode, p, bipolar, pw, smooth, dt)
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
