export default class Noise {
  constructor(ctx) {
    this.seeds = new Uint32Array(ctx.voices.length * _CHS_)
    for (let i = 0; i < this.seeds.length; i++)
      this.seeds[i] = (ctx.seed + i) >>> 0

    // Pink noise 7-tiered poles for Voss-McCartney approximation
    this.pinkState = []
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const chs = []
      this.pinkState.push(chs)

      for (let ch = 0; ch < _CHS_; ch++)
        chs.push(new Float32Array(7))
    }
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


  _step(vo, ch) {
    // Polynomial PRNG (LCG)
    const idx = vo * _CHS_ + ch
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

      const audio = outputs.audio[vo]

      // White noise
      for (let s = 0; s < _BLOCK_; s++)
        for (let ch = 0; ch < _CHS_; ch++)
          if (!stereo && (ch & 1)) audio[ch][s] = audio[ch & ~1][s]
          else audio[ch][s] = this._step(vo, ch)

      // Pink noise
      if (isPink)
        for (let ch = 0; ch < _CHS_; ch++)
          for (let s = 0; s < _BLOCK_; s++)
            audio[ch][s] = this._pink(audio[ch][s], this.pinkState[vo][ch])
    }
  }
}
