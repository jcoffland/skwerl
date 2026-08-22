import MultiDelay from '../algo/MultiDelay.js'


export default class Delay {
  constructor(ctx) {
    this.mdelay = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++)
      this.mdelay[vo] = new MultiDelay(8, 1, ctx.rate)
  }


  static get config() {
    return {
      cat:     'fx',
      width:   3,
      height:  2,

      inputs:  {
        audio: {type: 'audio', bypass: 'audio'},
        delayL: {
          type:    'signal',
          scale:   'log',
          min:     0,
          max:     8,
          default: 0,
          format:  'duration',
        },
        delayR: {
          type:    'signal',
          scale:   'log',
          min:     0,
          max:     8,
          default: 0,
          format:  'duration',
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
          format:  'freq',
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
          r: 0, t: 0, h: 0.25
        },
        {
          input:  'delayL',
          ui:     'knob',
          label:  'Left Delay',
          l: 0, t: 0.1,
        },
        {
          input:  'delayR',
          ui:     'knob',
          label:  'Right Delay',
          l: 1.05, t: 0.1,
        },
        {
          input:  'pong',
          ui:     'knob',
          l: 0, t: 1.25, h: 0.75,
        },
        {
          input:  'smooth',
          ui:     'knob',
          l: 1, t: 1.25, h: 0.75,
        },
        {
          input:  'damp',
          ui:     'knob',
          l: 2, t: 1.25, h: 0.75,
        },
        {
          input:  'feedback',
          ui:     'knob',
          marker: 1,
          l: 2.1, t: 0.4, h: 0.75,
        },
      ]
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) {
        this.mdelay[vo].reset()
        continue
      }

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
