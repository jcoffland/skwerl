import MultiDelay from '../algo/MultiDelay.js'


export default class Delay {
  get config() {
    return {
      width:   4,
      height:  2,
      inputs:  {
        audio: {kind: 'audio'},
        delayL: {
          kind:    'control',
          large:   true,
          type:    'log',
          min:     0,
          max:     8,
          default: 0,
          format:  'duration',
          label:   'Left Delay',
        },
        delayR: {
          kind:    'control',
          large:   true,
          type:    'log',
          min:     0,
          max:     8,
          default: 0,
          format:  'duration',
          label:   'Right Delay',
        },
        feedback: {
          kind:    'control',
          min:     0,
          max:     1,
          default: 0,
          label:   'Feedback',
        },
        pong: {
          kind:    'control',
          min:     0,
          max:     1,
          default: 0,
          label:   'Pong',
        },
        smooth: {
          kind:    'control',
          min:     0,
          max:     1,
          default: 0.5,
          label:   'Smooth',
        },
        damp: {
          kind:    'control',
          type:    'log',
          min:     200,      // Very dark, muffled
          max:     20000,    // Fully transparent (Nyquist)
          default: 15000,    // Slight "air" reduction
          format:  'freq',
          label:   'Damp',
        },
        mode: {
          kind:    'enum',
          choices: ['cubic', 'lagrange', 'allpass', 'linear'],
          default: 'cubic',
        },
      },
      outputs: {
        audio: {kind:  'audio'}
      },
    }
  }


  update(config, ctx) {
    for (const key of ['mode', 'smooth', 'damp'])
      this[key] = config.inputs[key].value

    if (!this.mdelay) this.mdelay = new MultiDelay(8, ctx.rate, 2, 1)
  }


  process(inputs, outputs, ctx) {
    if (!this.mdelay) return

    const dlyL = inputs.delayL
    const dlyR = inputs.delayR
    const fbk  = inputs.feedback
    const pong = inputs.pong

    this.mdelay.process(inputs.audio, [outputs.audio], [[dlyL, dlyR]],
      [[fbk, fbk]], [pong], this.mode, this.smooth, this.damp)
  }
}
