export default class ADSREnvelope {
  constructor(ctx) {
    this.state = new Array(ctx.voices)

    for (let vo = 0; vo < ctx.voices; vo++)
      this.state[vo] = {stage: 'idle', level: 0, lastGate: 0}
  }


  static get config() {
    return {
      inputs: {
        audio:   {type: 'audio'},
        gate:    {type: 'signal'},
        attack:  {
          ui:       'knob',
          scale:    'log',
          label:    'Attack',
          min:      0.0,
          max:      8.0,
          default:  0.2,
          format:   'duration',
        },
        decay:   {
          ui:       'knob',
          scale:    'log',
          label:    'Decay',
          min:      0.0,
          max:      8.0,
          default:  0.7,
          format:   'duration',
        },
        sustain:   {
          ui:       'knob',
          label:    'Sustain',
          min:      0.0,
          max:      1.0,
          default:  0.7,
          format:   'percent',
        },
        release:   {
          ui:       'knob',
          scale:    'log',
          label:    'Release',
          min:      0.0,
          max:      8.0,
          default:  0.3,
          format:   'duration',
        },
      },

      outputs: {
        audio: {type: 'audio'},
        env:   {},
      }
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices; vo++) {
      const state   = this.state[vo]
      const attack  = Math.max(0.001, inputs.attack[vo])
      const decay   = Math.max(0.001, inputs.decay[vo])
      const sustain = Math.max(0, Math.min(1, inputs.sustain[vo]))
      const release = Math.max(0.001, inputs.release[vo])

      for (let i = 0; i < 128; i++) {
        const gate = inputs.gate[vo][i]
        if (gate && !state.lastGate)      state.stage = 'attack'
        else if (!gate && state.lastGate) state.stage = 'release'
        state.lastGate = gate

        switch (state.stage) {
        case 'attack':
          state.level += 1 / (attack * ctx.rate)
          if (1 <= state.level) {
            state.level = 1
            state.stage = 'decay'
          }
          break

        case 'decay':
          state.level -= (1 - sustain) / (decay * ctx.rate)
          if (state.level <= sustain) {
            state.level = sustain
            state.stage = 'sustain'
          }
        break

        case 'sustain': state.level = sustain; break

        case 'release':
          state.level -= state.level / (release * ctx.rate)

          if (state.level < 0.0001) {
            state.level = 0
            state.stage = 'idle'
          }
          break

        default: state.level = 0
        }

        for (let ch = 0; ch < ctx.channels; ch++)
          outputs.audio[vo][ch][i] = inputs.audio[vo][ch][i] * state.level

        outputs.env[vo][i] = state.level
      }
    }
  }
}
