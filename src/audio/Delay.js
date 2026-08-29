import MultiDelay from '../algo/MultiDelay.js'


// Longest delay line, in seconds, and the ceiling on any delay time
export const MAX_DELAY = 8


// A delay's feedback path and interpolation: everything but the times, which
// are what Echo sets differently.  Fresh objects every call --
// AudioComponent.getConfig fills each port and element in place.
export const delayPorts = () => ({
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
})


// Their face: the right column and the bottom row.  The two cells at the top
// left are left to the times.
export const delayUI = () => ([
  {
    input:  'mode',
    ui:     'select',
    r: 0, t: 0, h: 0.25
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
])


export default class Delay {
  constructor(ctx) {
    this.mdelay = new Array(ctx.voices.length)
    this.dly    = new Array(_CHS_)   // One voice's times, per channel

    for (let vo = 0; vo < ctx.voices.length; vo++)
      this.mdelay[vo] = new MultiDelay(MAX_DELAY, 1, ctx.rate)
  }


  static get config() {
    return {
      cat:     'delay',
      width:   3,
      height:  2,

      inputs:  {
        audio: {type: 'audio', bypass: 'audio'},
        delayL: {
          type:    'signal',
          scale:   'log',
          min:     0,
          max:     MAX_DELAY,
          default: 0,
          format:  'duration',
        },
        delayR: {
          type:    'signal',
          scale:   'log',
          min:     0,
          max:     MAX_DELAY,
          default: 0,
          format:  'duration',
        },
        ...delayPorts(),
      },

      outputs: {
        audio: {type: 'audio'}
      },

      ui: [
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
        ...delayUI(),
      ]
    }
  }


  // One voice's delay times, per channel.  Echo takes its own from the tempo.
  times(inputs, vo) {
    this.dly[0] = inputs.delayL[vo]
    this.dly[1] = inputs.delayR[vo]
    return this.dly
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) {
        this.mdelay[vo].reset()
        continue
      }

      const fbk  = inputs.feedback[vo]
      const pong = inputs.pong[vo]

      this.mdelay[vo].process(inputs.audio[vo], [outputs.audio[vo]],
        [this.times(inputs, vo)], [[fbk, fbk]], [pong], inputs.mode,
        inputs.smooth[vo] ?? 0, inputs.damp[vo] ?? 0)
    }
  }
}
