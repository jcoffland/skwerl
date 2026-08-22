export class Follower {
  static step(input, env, attack, release, rate) {
    const absX = Math.abs(input)
    // Standard T60 coefficients
    const coeff = env < absX ? attack : release
    const g = 1.0 - Math.exp(-2.0 * Math.PI * coeff / rate)
    return env + g * (absX - env)
  }
}


export default class EnvFollower {
  constructor(ctx) {
    this.voices = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      this.voices[vo] = new Array(_CHS_)

      for (let ch = 0; ch < _CHS_; ch++)
        this.voices[vo][ch] = 0
    }
  }


  static get config() {
    return {
      cat:    'envelope',
      width:   2,
      height:  1,

      inputs:  {
        audio:  {type: 'audio', bypass: 'audio'},
        attack: {
          type:    'signal',
          min:     0.0001,
          max:     0.5,
          scale:   'log',
          default: 0.01,
          format:  'duration',
        },
        release: {
          type:    'signal',
          min:     0.001,
          max:     5,
          scale:   'log',
          default: 0.1,
          format:  'duration',
        }
      },

      outputs: {
        audio:  {type: 'audio'},
        signal: {type: 'signal'}
      },

      ui: [
        {
          input:  'attack',
          ui:     'knob',
          l: 0, t: 0,
        },
        {
          input:  'release',
          ui:     'knob',
          l: 1, t: 0,
        }
      ]
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const voice   = this.voices[vo]
      const attack  = inputs.attack[vo]
      const release = inputs.release[vo]
      let max       = 0

      for (let s = 0; s < _BLOCK_; s++) {
        for (let ch = 0; ch < _CHS_; ch++) {
          const sample = inputs.audio[vo][ch][s]
          outputs.audio[vo][ch][s] = sample

          const env   = voice[ch]
          const absX  = Math.abs(sample)
          const coeff = (env < absX ? attack[s] : release[s]) * ctx.rate
          const g     = 1.0 - Math.exp(-2.0 * Math.PI / coeff)
          voice[ch]   = env + g * (absX - env)

          if (max < voice[ch]) max = voice[ch]
        }

        outputs.signal[vo][s] = max
      }
    }
  }
}
