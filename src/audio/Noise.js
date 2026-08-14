export default class Noise {
  constructor(ctx) {
    this.seeds = new Uint32Array(ctx.voices.length * _CHS_)
    for (let i = 0; i < this.seeds.length; i++)
      this.seeds[i] = ctx.nextSeed()

    this.state = []
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const chs = []
      this.state.push(chs)

      for (let ch = 0; ch < _CHS_; ch++)
        chs.push(new Float32Array(7)) // Pink noise needs 7
    }
  }


  static get config() {
    return {
      cat:    'random',
      // Its own seed per voice and channel, so a note gets its own noise rather
      // than a copy of one stream: it joins a voice domain it feeds.
      perVoice: true,
      width:  1,
      height: 1,
      inputs: {
        type: {
          type: 'enum',
          choices: ['white', 'pink', 'red', 'blue', 'violet', 'grey'],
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
          l: 0, t: 0.5, w: 1, h: 0.5
        },
        {
          input: 'stereo',
          ui:    'button',
          icon:  'stereo',
          l: 0, t: 0, w: 1, h: 0.5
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
    // Pink noise 7-tiered poles for Voss-McCartney approximation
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


  _brownian(white, state) {
    // Accumulate with a 0.99 leak to prevent DC offset drift
    state[0] = (0.99 * state[0]) + (0.1 * white)
    return state[0] * 2 // Gain compensation
  }


  _blue(white, state) {
    const s = white - state[0]
    state[0] = white
    return s
  }


  _violet(white, state) {
    const diff = white - state[0]
    const out  = diff  - state[1] // Second derivative
    state[0]   = white
    state[1]   = diff
    return out * 2.0
  }


  _grey(white, state) {
    // Uses a combination of a low-shelf and high-shelf
    // to create the "perceptually flat" dip in the mids.
    state[0] = 0.98 * state[0] + 0.02 * white         // Boost lows  (~200Hz)
    state[1] = white - (0.7 * state[1] + 0.3 * white) // Boost highs (~6kHz)
    return state[0] * 0.8 + state[1] * 1.2
  }


  _distribution(type, white, state) {
    switch (type) {
    case 'pink':   return this._pink(white, state)
    case 'red':    return this._brownian(white, state)
    case 'blue':   return this._blue(white, state)
    case 'violet': return this._violet(white, state)
    case 'grey':   return this._grey(white, state)
    default:       return white
    }
  }


  process(inputs, outputs, ctx) {
    const type = inputs.type
    const stereo = inputs.stereo[0]

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const audio = outputs.audio[vo]

      // White noise
      for (let s = 0; s < _BLOCK_; s++)
        for (let ch = 0; ch < _CHS_; ch++)
          if (!stereo && (ch & 1)) audio[ch][s] = audio[ch ^ 1][s]
          else audio[ch][s] = this._step(vo, ch)

      // Other distributions
      for (let ch = 0; ch < _CHS_; ch++)
        for (let s = 0; s < _BLOCK_; s++) {
          const state = this.state[vo][ch]
          audio[ch][s] = this._distribution(type, audio[ch][s], state)
        }
    }
  }
}
