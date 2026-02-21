export default class ADSREnvelope {
  constructor(config) {
    this.stage    = 'idle'
    this.level    = 0
    this.lastGate = 0
  }


  get config() {
    return {
      inputs: {
        audio:   {kind: 'audio'},
        gate:    {},
        attack:  {
          kind:     'control',
          type:     'log',
          label:    'A',
          min:      0.0,
          max:      8.0,
          default:  0.2,
          format:   'duration',
        },
        decay:   {
          kind:     'control',
          type:     'log',
          label:    'D',
          min:      0.0,
          max:      8.0,
          default:  0.7,
          format:   'duration',
        },
        sustain:   {
          kind:     'control',
          label:    'S',
          min:      0.0,
          max:      1.0,
          default:  0.7,
          format:   'percent',
        },
        release:   {
          kind:     'control',
          type:     'log',
          label:    'R',
          min:      0.0,
          max:      8.0,
          default:  0.3,
          format:   'duration',
        },
      },

      outputs: {
        audio: {kind: 'audio'},
        env:   {},
      }
    }
  }


  process(inputs, outputs, ctx) {
    const attack  = Math.max(0.001, inputs.attack[0])
    const decay   = Math.max(0.001, inputs.decay[0])
    const sustain = Math.max(0, Math.min(1, inputs.sustain[0]))
    const release = Math.max(0.001, inputs.release[0])

    for (let i = 0; i < outputs.audio[0].length; i++) {
      const gate = inputs.gate[i]
      if (gate && !this.lastGate)      this.stage = 'attack'
      else if (!gate && this.lastGate) this.stage = 'release'
      this.lastGate = gate

      switch (this.stage) {
      case 'attack':
        this.level += 1 / (attack * ctx.rate)
        if (1 <= this.level) {
          this.level = 1
          this.stage = 'decay'
        }
        break

      case 'decay':
        this.level -= (1 - sustain) / (decay * ctx.rate)
        if (this.level <= sustain) {
          this.level = sustain
          this.stage = 'sustain'
        }
      break

      case 'sustain': this.level = sustain; break

      case 'release':
        this.level -= this.level / (release * ctx.rate)

        if (this.level < 0.0001) {
          this.level = 0
          this.stage = 'idle'
        }
        break

      default: this.level = 0
      }

      for (let ch = 0; ch < inputs.audio.length; ch++)
        outputs.audio[ch][i] = inputs.audio[ch][i] * this.level

      outputs.env[i] = this.level
    }
  }
}
