import MultiDelay from '../algo/MultiDelay.js'


export default class Delay {
  get config() {
    return {
      width:   3,
      height:  2,
      inputs:  {
        audio: {kind: 'audio'},
        mode: {
          kind:    'enum',
          choices: ['cubic', 'lagrange', 'allpass', 'linear'],
          default: 'cubic',
        },
        delay: {
          kind:    'control',
          large:   true,
          type:    'log',
          min:     0,
          max:     8,
          default: 0,
          format:  'duration',
        },
        smooth: {
          kind:    'control',
          min:     0,
          max:     1,
          default: 0.5,
        }
      },
      outputs: {
        audio: {kind:  'audio'}
      },
    }
  }


  update(config, ctx) {
    for (const key of ['mode', 'smooth'])
      this[key] = config.inputs[key].value

    if (!this.mdelay) this.mdelay = new MultiDelay(8, ctx.rate, 2, 1)
  }


  process(inputs, outputs, ctx) {
    if (!this.mdelay) return

    this.mdelay.process(inputs.audio, [outputs.audio], [inputs.delay],
      this.mode, this.smooth)
  }
}
