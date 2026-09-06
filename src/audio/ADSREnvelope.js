import Choke from '../algo/Choke.js'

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
    this.choke  = new Choke(ctx.voices.length)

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
        mute:    {type: 'signal'},   // choke: silence a note still sounding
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
          hue:    'green',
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
    // The four times stay audio-rate: when anything is wired to a source that
    // moves, they are re-read and the rates rebuilt every sample, as before.
    // When nothing is -- a knob, or a Voice Spread, which holds one value per
    // voice -- the same answer would be recomputed 128 times, so it is computed
    // once instead.  Sample 0 of a constant buffer IS every sample, so the two
    // are bit-identical; `fixed` only decides how often the work is done.
    const fixed = inputs.attack.constant && inputs.decay.constant &&
      inputs.sustain.constant && inputs.release.constant
    const muteConn = inputs.mute.connected

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue
      const state = this.state[vo]
      let sustain, aRate, dRate, rDen

      for (let i = 0; i < _BLOCK_; i++) {
        if (!fixed || !i) {
          const attack  = Math.max(1e-9, inputs.attack[vo][i])
          const decay   = Math.max(1e-9, inputs.decay[vo][i])
          const release = Math.max(1e-9, inputs.release[vo][i])

          sustain = Math.max(0, Math.min(1, inputs.sustain[vo][i]))
          aRate   = 1 / (attack * ctx.rate)
          dRate   = (1 - sustain) / (decay * ctx.rate)
          // The denominator, not its reciprocal: the release divides a level
          // that moves, and a * (1/b) is not a / b.
          rDen    = release * ctx.rate
        }

        const gate = inputs.gate[vo][i]
        let startRelease

        if (0 < gate && state.lastGate <= 0) state.stage = ATTACK
        else if (gate <= 0 && 0 < state.lastGate) {
          state.stage    = RELEASE
          state.startRel = state.level
        }
        state.lastGate = gate

        switch (state.stage) {
        case ATTACK:
          state.level += aRate
          if (1 <= state.level) {
            state.level = 1
            state.stage = DECAY
          }
          break

        case DECAY:
          state.level -= dRate
          if (state.level <= sustain) {
            state.level = sustain
            state.stage = SUSTAIN
          }
        break

        case SUSTAIN: state.level = sustain; break

        case RELEASE:
          state.level -= state.startRel / rDen

          if (state.level < 0.0001) {
            state.level = 0
            state.stage = IDLE
          }
          break

        default: state.level = 0
        }

        // The choke rides OVER the stage machine rather than inside it: what a
        // mute has to silence is whatever the envelope is doing, whichever
        // stage that is.  A pulse shorter than the ramp only ducks the note; a
        // gate held long enough to reach zero ends it, which is what releases
        // the voice.
        const gain = muteConn
          ? this.choke.at(vo, inputs.mute[vo][i], ctx.rate) : 1
        if (!gain) {state.level = 0; state.stage = IDLE}
        const level = state.level * gain

        for (let ch = 0; ch < _CHS_; ch++)
          outputs.audio[vo][ch][i] = inputs.audio[vo][ch][i] * level

        outputs.env[vo][i] = level
      }

      if (state.stage != IDLE) ctx.voices[vo].live = true
    }
  }
}
