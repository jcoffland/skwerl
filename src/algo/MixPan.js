import LUT from '../algo/LUT.js'


const smooth = (value, target, r, min = 0.01) => {
  if (target - min < value && value < target + min) return target
  return value * r + target * (1 - r)
}


export default n => {
  const INPUTS = n

  class MixPan {
    constructor(ctx) {
      this.sinLUT = new LUT(x => Math.sin(x * Math.PI / 2))
      this.dbLUT  = new LUT(x => x <= -60 ? 0 : Math.pow(10, x / 20), -60, 20)
      this.pan    = new Float32Array(ctx.voices * INPUTS)
      this.gain   = new Float32Array(ctx.voices * INPUTS)
      this.r      = Math.exp(-1 / (0.01 * ctx.rate)) // 10ms smoothing time
    }


    static get config() {
      const config = {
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

        ui.push(...[
          {
            ui:     'knob',
            input:  `gain${i}`,
            format: 'db',
            marker: 0,
            x: 0, y: i,
          },
          {
            ui:     'knob',
            input:  `pan${i}`,
            format: 'percent',
            x: 1, y: i,
          },
          {
            ui:    'button',
            input: `enable${i}`,
            icon:  'Volume',
            x: 0.58, y: i + 0.15, h: 0.25
          },
        ])

        if (1 < INPUTS)
          ui.push({
            ui:    'button',
            input: `solo${i}`,
            label: 'S',
            x: 0.5, y: i + 0.55, h: 0.25
          })
      }

      config.inputs.audio0.bypass = 'audio'

      return config
    }


    process(inputs, outputs, ctx) {
      let isSolo = false
      for (let i = 0; i < INPUTS; i++)
        if (1 < INPUTS && inputs[`solo${i}`][0]) isSolo = true

      for (let vo = 0; vo < ctx.voices; vo++) {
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
            const panTgt  = (panIn[s] + 1) * 0.5

            const vi      = INPUTS * vo + i
            this.gain[vi] = smooth(this.gain[vi], gainTgt, this.r)
            this.pan[vi]  = smooth(this.pan[vi],  panTgt,  this.r)
            const gain    = this.gain[vi]
            const pan     = this.pan[vi]

            for (let ch = 0; ch < _CHS_; ch++) {
              const level = gain * this.sinLUT.get(ch ? pan : (1 - pan))
              output[ch][s] += input[ch][s] * level
            }
          }
        }
      }
    }
  }

  return MixPan
}