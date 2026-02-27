import MultiDelay from '../algo/MultiDelay.js'


export default class Delay {
  constructor(ctx) {
    this.mdelay = new Array(ctx.voices)

    for (let vo = 0; vo < ctx.voices; vo++)
      this.mdelay[vo] = new MultiDelay(8, ctx.rate, ctx.channels, 1)
  }


  static get config() {
    return {
      width:   3,
      height:  2,
      inputs:  {
        audio: {type: 'audio'},
        delayL: {
          type:    'signal',
          ui:      'knob',
          large:   true,
          scale:   'log',
          min:     0,
          max:     8,
          default: 0,
          format:  'duration',
          label:   'Left Delay',
        },
        delayR: {
          type:    'signal',
          ui:      'knob',
          large:   true,
          scale:   'log',
          min:     0,
          max:     8,
          default: 0,
          format:  'duration',
          label:   'Right Delay',
        },
        feedback: {
          type:    'signal',
          ui:      'knob',
          min:     0,
          max:     1.5,
          marker:  1,
          default: 0,
          label:   'Feedback',
        },
        pong: {
          type:    'signal',
          ui:      'knob',
          min:     0,
          max:     1,
          default: 0,
          label:   'Pong',
        },
        smooth: {
          ui:      'knob',
          min:     0,
          max:     1,
          default: 0.5,
          label:   'Smooth',
        },
        damp: {
          ui:      'knob',
          scale:   'log',
          min:     200,      // Very dark, muffled
          max:     20000,    // Fully transparent (Nyquist)
          default: 15000,    // Slight "air" reduction
          format:  'freq',
          label:   'Damp',
        },
        mode: {
          type:    'enum',
          ui:      'select',
          choices: ['cubic', 'lagrange', 'allpass', 'linear'],
          default: 'cubic',
        },
      },
      outputs: {
        audio: {type: 'audio'}
      },
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices; vo++) {
      const dlyL = inputs.delayL[vo]
      const dlyR = inputs.delayR[vo]
      const fbk  = inputs.feedback[vo]
      const pong = inputs.pong[vo]

      this.mdelay[vo].process(inputs.audio[vo], [outputs.audio[vo]],
        [[dlyL, dlyR]], [[fbk, fbk]], [pong], inputs.mode,
        inputs.smooth[vo] ?? 0, inputs.damp[vo] ?? 0)
    }
  }
}
