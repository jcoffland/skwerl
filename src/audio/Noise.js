export default class Noise {
  constructor(ctx) {
    this.seeds = new Uint32Array(ctx.voices.length * 2)

    for (let i = 0; i < this.seeds.length; i++)
      this.seeds[i] = (ctx.seed + i) >>> 0

    // Pink noise state: 7-tiered poles for Voss-McCartney approximation
    // Stored as [voice][channel][pole]
    this.pinkState = Array.from({length: ctx.voices.length},
      () => [new Float32Array(7), new Float32Array(7)])
  }


  static get config() {
    return {
      cat:    'random',
      width:  1,
      height: 1,
      inputs: {
        type: {
          type: 'enum',
          choices: ['white', 'pink'],
          default: 'white',
        },
        stereo: {
          type:    'scalar',
          min:     0,
          max:     1,
          default: 1,
        }
      },

      outputs: {audio: {type: 'audio'}},

      ui: [
        {
          input: 'type',
          ui:    'select',
          x: 0, y: 0.5, w: 1, h: 0.5
        },
        {
          input: 'stereo',
          ui:    'button',
          icon:  'stereo',
          x: 0, y: 0, w: 1, h: 0.5
        },
      ]
    }
  }


  // Polynomial PRNG (LCG)
  _step(vo, ch) {
    const idx = vo * 2 + ch
    this.seeds[idx] = (this.seeds[idx] * 1664525 + 1013904223) >>> 0
    return (this.seeds[idx] / 0xFFFFFFFF) * 2 - 1
  }


  _pink(white, state) {
    state[0] = 0.99886 * state[0] + white * 0.0555179
    state[1] = 0.99332 * state[1] + white * 0.0750759
    state[2] = 0.96900 * state[2] + white * 0.1538520
    state[3] = 0.86650 * state[3] + white * 0.3104856
    state[4] = 0.55000 * state[4] + white * 0.5329522
    state[5] = -0.7616 * state[5] - white * 0.0168980
    const out = state[0] + state[1] + state[2] + state[3] + state[4] +
      state[5] + state[6] + white * 0.5362
    state[6] = white * 0.115926

    return out * 0.25 // Gain compensation
  }


  process(inputs, outputs, ctx) {
    const isPink = inputs.type === 'pink'
    const stereo = inputs.stereo[0]

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const outL = outputs.audio[vo][0]
      const outR = outputs.audio[vo][1]

      for (let i = 0; i < outL.length; i++) {
        let whiteL = this._step(vo, 0)
        let whiteR = stereo ? this._step(vo, 1) : whiteL

        if (isPink) {
          outL[i] = this._pink(whiteL, this.pinkState[vo][0])
          outR[i] = this._pink(whiteR, this.pinkState[vo][1])

        } else {
          outL[i] = whiteL
          outR[i] = whiteR
        }
      }
    }
  }
}
