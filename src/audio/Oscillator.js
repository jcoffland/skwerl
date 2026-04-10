export default class Oscillator {
  constructor(ctx) {
    this.phase       = new Float32Array(ctx.voices.length)
    this.lastGate    = new Float32Array(ctx.voices.length)
    this.lastType    = undefined
    this.lastBipolar = undefined
    this.signal      = new Float32Array(_BLOCK_)
    this.sigBytes    = new Uint8Array(this.signal.buffer)
  }


  static get config() {
    return {
      cat:    'oscillator',
      width:  2,
      height: 2,
      inputs: {
        freq:  {type: 'signal'},
        phase: {type: 'signal'},
        gate:  {type: 'signal'},
        type:  {
          type: 'enum',
          choices: ['sine', 'saw', 'square', 'triangle', 'esaw', 'psine'],
        },
        bipolar: {
          type:    'scalar',
          min:     0,
          max:     1,
          default: 1,
        }
      },

      outputs: {audio:  {type: 'audio'}},
      state:   {signal: {}},

      ui: [
        {state: 'signal',  ui: 'sigplot', l: 0, t: 0, w: 2, h: 1.5},
        {input: 'type',    ui: 'select',  l: 0, t: 1.5, h: 0.5},
        {input: 'bipolar', ui: 'button',  label: '+/-', l: 1, t: 1.5, h: 0.5},
      ]
    }
  }


  _sample(type, phase) {
    switch (type) {
    case 'sine':     return Math.sin(2 * Math.PI * phase)
    case 'saw':      return 2 * phase - 1
    case 'square':   return 0.5 < phase ? 1 : -1
    case 'triangle': return 1 - 4 * Math.abs(0.5 - phase)

    case 'esaw':
      const curve = 3
      return (Math.exp(curve * phase) - 1) / (Math.exp(curve) - 1) * 2 - 1

    case 'psine':
      const x = (phase * 2) - 1
      return -4 * x * (1 - Math.abs(x))

    default: return 0
    }
  }


  sample(type, phase) {
    const sample = this._sample(type, phase)
    return this.bipolar ? sample : (sample * 0.5 + 0.5)
  }


  update(config, ctx) {
    if (this.lastType != this.type || this.lastBipolar != this.bipolar) {
      this.lastType    = this.type
      this.lastBipolar = this.bipolar

      for (let i = 0; i < _BLOCK_; i++)
        this.signal[i] = this.sample(this.type, i / (_BLOCK_ - 1))

      ctx.update(config.state.signal._index, this.sigBytes)
    }
  }


  process(inputs, outputs, ctx) {
    this.type    = inputs.type
    this.bipolar = inputs.bipolar[0]

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      for (let i = 0; i < inputs.freq[vo].length; i++) {
        // Reset phase on rising gate
        const gate = inputs.gate[vo][i]
        if (gate && !this.lastGate[vo]) this.phase[vo] = 0
        this.lastGate[vo] = gate

        // Current phase
        let phase = this.phase[vo] + inputs.phase[vo][i]

        // Update phase
        this.phase[vo] += inputs.freq[vo][i] / ctx.rate
        this.phase[vo] -= Math.floor(this.phase[vo])

        // Sample
        let sample = this.sample(inputs.type, phase)
        for (let out of outputs.audio[vo]) out[i] = sample
      }
    }
  }
}
