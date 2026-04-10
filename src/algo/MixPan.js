import LUT      from './LUT.js'
import {smooth} from './util.js'


export default n => {
  const INPUTS = n

  class MixPan {
    constructor(ctx) {
      this.dbLUT = new LUT(x => x <= -60 ? 0 : Math.pow(10, x / 20), -60, 20)
      this.pan   = new Float32Array(ctx.voices.length * INPUTS)
      this.gain  = new Float32Array(ctx.voices.length * INPUTS)
    }


    static get config() {
      const config = {
        cat:     'mix',
        width:   2,
        height:  INPUTS,
        inputs:  {},
        outputs: {audio: {type: 'audio'}},
        ui:      [],
      }

      const ins = config.inputs
      const ui  = config.ui
      for (let i = 0; i < INPUTS; i++) {
        ins[`audio${i}`]  = {type: 'audio', bypass: 'audio'}
        ins[`gain${i}`]   = {type: 'signal', min: -60, max: 20, default: 0}
        ins[`pan${i}`]    = {type: 'signal', min: -1,  max: 1,  default: 0}
        ins[`enable${i}`] = {type: 'scalar', default: 1}
        if (1 < INPUTS) ins[`solo${i}`] = {type: 'scalar', default: 0}

        ui.push(...[{
          ui:     'port',
          input:  `audio${i}`,
          t: i * 16 * 5 + 5

        }, {
          ui:     'knob',
          input:  `gain${i}`,
          format: 'db',
          marker: 0,
          l: 0, t: i, h: 0.75

        }, {
          ui:     'knob',
          input:  `pan${i}`,
          format: 'percent',
          l: 1, t: i, h: 0.75

        }, {
          ui:    'button',
          input: `enable${i}`,
          icon:  'Volume',
          l: 0.95, t: i + 0.15, h: 0.25, w: 0.25,
        }])

        if (1 < INPUTS)
          ui.push({
            ui:    'button',
            input: `solo${i}`,
            label: 'S',
            l: 0.9, t: i + 0.55, h: 0.25, w: 0.25,
          })
      }

      config.inputs.audio0.bypass = 'audio'

      return config
    }


    process(inputs, outputs, ctx) {
      let isSolo = false
      for (let i = 0; i < INPUTS; i++)
        if (1 < INPUTS && inputs[`solo${i}`][0]) isSolo = true

      for (let vo = 0; vo < ctx.voices.length; vo++) {
        if (!ctx.voices[vo].active) continue

        const output = outputs.audio[vo]

        for (let ch = 0; ch < _CHS_; ch++)
          output[ch].fill(0)

        for (let i = 0; i < INPUTS; i++) {
          if (!inputs[`audio${i}`].connected) continue

          const enable = inputs[`enable${i}`][vo]
          const solo   = 1 < INPUTS ? inputs[`solo${i}`][vo] : false
          const off    = !solo && (!enable || isSolo)

          const input  = inputs[`audio${i}`][vo]
          const gainIn = inputs[`gain${i}`][vo]
          const panIn  = inputs[`pan${i}`][vo]

          for (let s = 0; s < _BLOCK_; s++) {
            const gainTgt = off ? 0 : this.dbLUT.get(gainIn[s])
            const panTgt  = panIn[s]

            const vi    = INPUTS * vo + i
            const gain  = this.gain[vi] = smooth(this.gain[vi], gainTgt)
            const pan   = this.pan[vi]  = smooth(this.pan[vi],  panTgt)
            const drop  = 1 - Math.abs(pan)
            const curve = drop * drop

            for (let ch = 0; ch < _CHS_; ch++) {
              const balance = Math.min(1.0, ((ch & 1) == pan < 0)? curve : 1)
              output[ch][s] += input[ch][s] * gain * balance
            }
          }
        }
      }
    }
  }

  return MixPan
}