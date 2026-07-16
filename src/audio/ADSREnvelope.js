const IDLE    = 0
const ATTACK  = 1
const DECAY   = 2
const SUSTAIN = 3
const RELEASE = 4


export default class ADSREnvelope {
  constructor(ctx) {
    this.state  = new Array(ctx.voices.length)
    this.voices = new Float32Array(ctx.voices.length * 2)
    this.bytes  = new Uint8Array(this.voices.buffer)

    for (let vo = 0; vo < ctx.voices.length; vo++)
      this.state[vo] = {stage: IDLE, level: 0, lastGate: 0}
  }


  static get config() {
    return {
      name:   'ADSR',
      cat:    'envelope',
      width:  3,
      height: 2,

      inputs: {
        audio:   {type: 'audio', bypass: 'audio'},
        gate:    {type: 'signal'},
        attack:  {
          type:    'signal',
          scale:   'log',
          label:   'Attack',
          min:     0.0,
          max:     8.0,
          default: 0.2,
          format:  'duration',
        },
        decay:   {
          type:    'signal',
          scale:   'log',
          label:   'Decay',
          min:     0.0,
          max:     8.0,
          default: 0.7,
          format:  'duration',
        },
        sustain: {
          type:    'signal',
          label:   'Sustain',
          min:     0.0,
          max:     1.0,
          default: 0.7,
          format:  'percent',
        },
        release: {
          type:    'signal',
          scale:   'log',
          label:   'Release',
          min:     0.0,
          max:     8.0,
          default: 0.3,
          format:  'duration',
        },
      },

      state: {env: {}},

      outputs: {
        audio: {type: 'audio'},
        env:   {type: 'signal'},
      },

      ui: [
        {
          ui:     'envelope',
          state:  'env',
          l: 0, t: 0, w: 3, h: 1.25
        },
        {
          ui:     'knob',
          input:  'attack',
          l: 0.00, t: 1.25, w: 0.75, h: 0.75
        },
        {
          ui:     'knob',
          input:  'decay',
          l: 0.75, t: 1.25, w: 0.75, h: 0.75
        },
        {
          ui:     'knob',
          input:  'sustain',
          format: 'percent',
          l: 1.50, t: 1.25, w: 0.75, h: 0.75
        },
        {
          ui:     'knob',
          input:  'release',
          l: 2.25, t: 1.25, w: 0.75, h: 0.75
        },
      ]
    }
  }


  update(config, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const active = ctx.voices[vo].active
      this.voices[vo * 2 + 0] = active ? this.state[vo].stage : IDLE
      this.voices[vo * 2 + 1] = active ? this.state[vo].level : 0
    }

    ctx.update(config.state.env._index, this.bytes)
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue
      const state = this.state[vo]

      for (let i = 0; i < _BLOCK_; i++) {
        const attack  = Math.max(1e-9, inputs.attack[vo][i])
        const decay   = Math.max(1e-9, inputs.decay[vo][i])
        const sustain = Math.max(0, Math.min(1, inputs.sustain[vo][i]))
        const release = Math.max(1e-9, inputs.release[vo][i])
        const gate    = inputs.gate[vo][i]
        let startRelease

        if (0 < gate && state.lastGate <= 0) state.stage = ATTACK
        else if (gate <= 0 && 0 < state.lastGate) {
          state.stage    = RELEASE
          state.startRel = state.level
        }
        state.lastGate = gate

        switch (state.stage) {
        case ATTACK:
          state.level += 1 / (attack * ctx.rate)
          if (1 <= state.level) {
            state.level = 1
            state.stage = DECAY
          }
          break

        case DECAY:
          state.level -= (1 - sustain) / (decay * ctx.rate)
          if (state.level <= sustain) {
            state.level = sustain
            state.stage = SUSTAIN
          }
        break

        case SUSTAIN: state.level = sustain; break

        case RELEASE:
          state.level -= state.startRel / (release * ctx.rate)

          if (state.level < 0.0001) {
            state.level = 0
            state.stage = IDLE
          }
          break

        default: state.level = 0
        }

        for (let ch = 0; ch < _CHS_; ch++)
          outputs.audio[vo][ch][i] = inputs.audio[vo][ch][i] * state.level

        outputs.env[vo][i] = state.level
      }

      if (state.stage != IDLE) ctx.voices[vo].live = true
    }
  }
}
