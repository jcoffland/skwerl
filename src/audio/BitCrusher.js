export default class BitCrusher {
  constructor(ctx) {
    this.state = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      this.state[vo] = {
        last:  new Float32Array(_CHS_), // Sample-and-hold buffer per channel
        timer: 0
      }
    }
  }


  static get config() {
    return {
      cat:    'fx',
      width:  2,
      height: 1,

      inputs: {
        audio: {type: 'audio', bypass: 'audio'},
        bits:  {
          type:    'signal',
          min:     1,
          max:     16,
          default: 8,
          step:    1,
        },
        rate: {
          type:    'signal',
          min:     1,
          max:     1024,
          scale:   'log',
          default: 1,
          step:    1,
          format:  'int',
        },
        mix: {
          type:    'signal',
          min:     0,
          max:     1,
          default: 1,
          format:  'percent',
        }
      },

      outputs: {audio: {type: 'audio'}},

      ui: [
        {
          input:  'rate',
          ui:     'knob',
          l: 0, t: 0, w: 0.66,
        },
        {
          input:  'bits',
          ui:     'knob',
          l: 0.66, t: 0, w: 0.66,
        },
        {
          input:  'mix',
          ui:     'knob',
          l: 1.33, t: 0, w: 0.66,
        }
      ]
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue
      const state = this.state[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        const rate  = Math.max(1, inputs.rate[vo][s] | 0)
        const mix   = inputs.mix[vo][s]
        const steps = 1 << (inputs.bits[vo][s] | 0)

        // Sample rate reduction
        const update = rate <= state.timer
        if (update) state.timer = 0
        state.timer++

        for (let ch = 0; ch < _CHS_; ch++) {
          const input = inputs.audio[vo][ch][s]

          // Update held sample if timer elapsed
          if (update) state.last[ch] = Math.round(input * steps) / steps

          // Final Wet/Dry Mix
          outputs.audio[vo][ch][s] = input + (state.last[ch] - input) * mix
        }
      }
    }
  }
}
