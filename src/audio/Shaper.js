import ShaperFuncs   from '../algo/ShaperFuncs.js'
import VoicePlot     from '../engine/VoicePlot.js'
import {smooth, dbToLevel} from '../algo/util.js'

const CURVE = 256    // points of the drawn transfer curve, per voice


export default class Shaper {
  constructor(ctx) {
    this.shaper = new ShaperFuncs()

    this.voices = new Array(ctx.voices.length)
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      this.voices[vo] = new Array(_CHS_)

      for (let ch = 0; ch < _CHS_; ch++)
        this.voices[vo][ch] = {
          x1: 0, y1: 0, z1: 0, s1: 0,
          gain: 0,
        }
    }

    this.r = Math.exp(-1 / (0.01 * ctx.rate)) // 10ms smoothing time

    // The transfer curve, per voice: gain and mix are signals, so a note driven
    // harder than the one next to it draws its own curve (see VoicePlot)
    this.plot = new VoicePlot(ctx.voices.length, CURVE, 2)
    this.pars = new Float32Array(2)
  }


  static get config() {
    return {
      cat:    'fx',
      width:   2,
      height:  2,

      inputs:  {
        audio: {type: 'audio', bypass: 'audio'},
        gain: {
          type:    'signal',
          min: -12,
          max: 60,
          default: 0,
          format:  'db',
        },
        mix:  {
          type:    'signal',
          min:     0,
          max:     1,
          default: 1.0,
        },
        type: {
          type:    'enum',
          choices: [
            'tanh', 'erf', 'softSign', 'sigmoid', 'cubic', 'sine', 'fold',
            'tube', 'hardClip', 'rectify'],
          default: 'tanh',
        }
      },

      outputs: {audio: {type: 'audio'}},
      state:   {signal: {}},

      ui: [
        {state: 'signal', ui: 'sigplot', hue: 'gold',
          l: 0, t: 0, w: 1.25, h: 1.25},
        {
          input:  'gain',
          ui:     'knob',
          marker: 0,
          l: 1.3, t: 0, w: 0.75, h: 0.75,
        },
        {
          input:  'mix',
          ui:     'knob',
          l: 1.3, t: 1, w: 0.75, h: 0.75,
        },
        {
          input:  'type',
          ui:     'select',
          l: 0, t: 1.5, w: 1.25, h: 0.3,
          labels: {
            tanh:      'Hyper Tan',
            erf:       'Err Function',
            softSign:  'Soft Sign',
            sigmoid:   'Sigmoid',
            cubic:     'Cubic',
            sine:      'Sine',
            fold:      'Wavefolder',
            tube:      'Asym Tube',
            hardClip:  'Hard Clip',
            rectify:   'Rectifier',
          }
        },
      ]
    }
  }


  update(config, ctx) {
    const ins = this.ins
    if (!ins) return

    // One enum for the whole component, so a change to it redraws every voice
    if (this.lastType != this.type) {
      this.lastType = this.type
      this.plot.reset()
    }

    const pars = this.pars

    this.plot.update(config, ctx, 'signal',
      vo => {
        pars[0] = ins.gain[vo][0]
        pars[1] = ins.mix[vo][0]
        return pars
      },

      (curve, vo) => {
        const gain = dbToLevel(ins.gain[vo][0])
        const mix  = ins.mix[vo][0]

        for (let i = 0; i < CURVE; i++) {
          const x = (4 * i / CURVE - 2) * gain
          curve[i] = x + (this.fn(x) - x) * mix
        }
      })
  }


  setType(type) {
    if (this.type == type) return
    this.type = type
    this.fn   = this.shaper[type].bind(this.shaper)
    this.os   = ['fold', 'cubic', 'tube', 'hardClip'].includes(type)
  }


  process(inputs, outputs, ctx) {
    this.setType(inputs.type)

    // What update() draws from; see Waveshaper for why holding it is safe
    this.ins = inputs

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      for (let s = 0; s < _BLOCK_; s++) {
        const gainT = dbToLevel(inputs.gain[vo][s])
        const mix   = inputs.mix[vo][s]

        for (let ch = 0; ch < _CHS_; ch++) {
          const voice  = this.voices[vo][ch]
          const gain   = voice.gain = smooth(voice.gain, gainT, this.r)
          const sample = inputs.audio[vo][ch][s] * gain

          let sat
          if (this.os) { // Oversample
            const mid  = (sample + voice.z1) * 0.5
            voice.z1   = sample
            const out1 = this.fn(mid)
            const out2 = this.fn(sample)
            sat        = (out1 + voice.s1) * 0.5
            voice.s1   = out2

          } else sat = this.fn(sample)

          outputs.audio[vo][ch][s] = sample + (sat - sample) * mix
        }
      }
    }
  }
}