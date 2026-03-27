import LUT from '../algo/LUT.js'
import {smooth, sinLUT} from '../algo/util.js'


// One-pole allpass function: preserves amplitude, shifts phase
const allpass = (x, z1, a) => {
  const out   = a * x + z1
  const nextZ = x - a * out
  return [out, nextZ]
}


const aLUT = new LUT(oct => {
  const f = Math.pow(2, oct)
  // Clamp at 20kHz to stay safe from the 36kHz tan == -1 crash
  const safeF = Math.min(f, 20000)
  const tan = Math.tan((Math.PI * safeF) / 48000)
  return (tan - 1) / (tan + 1)
}, 4, 15) // Covers ~16Hz to 32kHz


const logLUT = new LUT(f => Math.log2(f), 20, 20000)


export default class Phaser {
  constructor(ctx) {
    this.voices = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++)
      this.voices[vo] = {
        // 8 stages of filter state (z1) per channel
        z: Array.from({length: _CHS_}, () => new Float32Array(8)),
        lfo: 0,
        fbk: new Float32Array(_CHS_)
      }
  }


  static get config() {
    return {
      cat: 'fx',
      width: 2,
      height: 2,

      inputs: {
        audio: {type: 'audio', bypass: 'audio'},
        freq:  {
          type:    'signal',
          scale:   'log',
          min:     20,
          max:     20000,
          default: 1000,
        },
        feedback:   {
          type:    'signal',
          min:     0,
          max:     0.99,
          default: 0.5,
        },
        rate:  {
          type:    'signal',
          scale:   'log',
          min:     0.01,
          max:     20000,
          default: 0.5,
        },
        depth: {
          type:    'signal',
          min:     0,
          max:     1,
          default: 0.5
        },
        mix:   {
          type:    'signal',
          min:     0,
          max:     1,
          default: 0.5
        }
      },

      outputs: {audio: {type: 'audio'}},

      ui: [
        {
          input:  'freq',
          ui:     'knob',
          format: 'freq',
          x: 0, y: 0, w: 2, h: 1,
        },
        {input: 'feedback', ui: 'knob', x: 0, y: 0.75, h: 0.66},
        {input: 'mix',      ui: 'knob', x: 1, y: 0.75, h: 0.66},
        {
          input:  'rate',
          ui:     'knob',
          format: 'freq',
          x: 0, y: 1.4, h: 0.66
        },
        {input: 'depth',    ui: 'knob', x: 1, y: 1.4, h: 0.66}
      ]
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue
      const voice = this.voices[vo]

      if (voice.freq == undefined) {
        voice.freq  = inputs.freq[vo][0]
        voice.depth = inputs.depth[vo][0]
      }

      for (let s = 0; s < _BLOCK_; s++) {
        voice.freq  = smooth(voice.freq,  inputs.freq[vo][s])
        voice.depth = smooth(voice.depth, inputs.depth[vo][s])

        const rate  = inputs.rate[vo][s]
        const fb    = inputs.feedback[vo][s]
        const mix   = inputs.mix[vo][s]

        // Exponential LFO sweep
        const lfoVal = sinLUT.get(voice.lfo)

        // Map frequency to all-pass coefficient 'a'
        const oct = logLUT.get(voice.freq) + (lfoVal * voice.depth * 2)
        const a   = aLUT.get(oct)

        for (let ch = 0; ch < _CHS_; ch++) {
          const input = inputs.audio[vo][ch][s]

          // Inject feedback
          let curr = input + voice.fbk[ch] * fb

          // Process 8 stages
          for (let i = 0; i < 8; i++) {
            const [out, nextZ] = allpass(curr, voice.z[ch][i], a)
            voice.z[ch][i] = nextZ
            curr = out
          }

          // Update feedback history and mix
          voice.fbk[ch] = curr
          outputs.audio[vo][ch][s] = input + (curr - input) * mix
        }

        // Update LFO phase
        voice.lfo += (2 * Math.PI * rate) / ctx.rate
        if (2 * Math.PI < voice.lfo) voice.lfo -= 2 * Math.PI
      }
    }
  }
}
