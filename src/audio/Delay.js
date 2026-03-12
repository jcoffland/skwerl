import MultiDelay from '../algo/MultiDelay.js'


export default class Delay {
  constructor(ctx) {
    this.mdelay = new Array(ctx.voices)

    for (let vo = 0; vo < ctx.voices; vo++)
      this.mdelay[vo] = new MultiDelay(8, ctx.rate, 1)
  }


  static get config() {
    return {
      width:   3,
      height:  3,

      inputs:  {
        audio: {type: 'audio', bypass: 'audio'},
        delayL: {
          type:    'signal',
          scale:   'log',
          min:     0,
          max:     8,
          default: 0,
        },
        delayR: {
          type:    'signal',
          scale:   'log',
          min:     0,
          max:     8,
          default: 0,
        },
        feedback: {
          type:    'signal',
          min:     0,
          max:     1.5,
          default: 0,
        },
        pong: {
          type:    'signal',
          min:     0,
          max:     1,
          default: 0,
        },
        smooth: {
          min:     0,
          max:     1,
          default: 0.5,
        },
        damp: {
          scale:   'log',
          min:     200,      // Very dark, muffled
          max:     20000,    // Fully transparent (Nyquist)
          default: 15000,    // Slight "air" reduction
        },
        mode: {
          type:    'enum',
          choices: ['cubic', 'lagrange', 'allpass', 'linear'],
          default: 'cubic',
        },
      },

      outputs: {
        audio: {type: 'audio'}
      },

      ui: [
        {
          input:  'mode',
          ui:     'select',
          x:       0.25,
          y:       0,
          h:       0.5
        },
        {
          input:  'delayL',
          ui:     'knob',
          large:  true,
          format: 'duration',
          label:  'Left Delay',
          x:      0.1,
          y:      0.7
        },
        {
          input:  'delayR',
          ui:     'knob',
          large:  true,
          format: 'duration',
          label:  'Right Delay',
          x:      1.2,
          y:      0.7
        },
        {
          input:  'feedback',
          ui:     'knob',
          marker: 1,
          x:      2.1,
          y:      0
        },
        {
          input:  'pong',
          ui:     'knob',
          x:      0,
          y:      2
        },
        {
          input:  'smooth',
          ui:     'knob',
          x:      1,
          y:      2
        },
        {
          input:  'damp',
          ui:     'knob',
          format: 'freq',
          x:      2,
          y:      2
        },
      ]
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
