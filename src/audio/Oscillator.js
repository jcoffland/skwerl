export default class Oscillator {
  constructor() {
    this.phase    = 0
    this.lastGate = 0
    this.lastType = undefined
    this.signal   = new Float32Array(128)
    this.sigBytes = new Uint8Array(this.signal.buffer)
  }


  get config() {
    return {
      inputs: {
        freq:  {kind: 'freq'},
        phase: {kind: 'phase'},
        gate:  {kind: 'gate'},
        type: {
          kind:    'enum',
          choices: ['sine', 'saw', 'square', 'triangle', 'esaw', 'psine'],
        }
      },

      outputs: {audio:  {kind: 'audio'}},
      state:   {signal: {kind: 'signal'}},
    }
  }


  sample(type, phase) {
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


  update(config, ctx) {
    const type = config.inputs.type.value

    if (this.lastType != type) {
      this.lastType = type

      for (let i = 0; i < this.signal.length; i++)
        this.signal[i] = this.sample(type, i / (this.signal.length - 1))

      ctx.update(config.state.signal.index, this.sigBytes)
    }
  }


  process(inputs, outputs, ctx) {
    for (let i = 0; i < inputs.phase.length; i++) {
      // Reset phase on rising gate
      const gate = inputs.gate[i]
      if (gate && !this.lastGate) this.phase = 0
      this.lastGate = gate

      // Current phase
      let phase = this.phase + inputs.phase[i]

      // Update phase
      this.phase += inputs.freq[i] / ctx.rate
      while (1 <= this.phase) this.phase -= 1

      // Sample
      const sample = this.sample(inputs.type, phase)
      for (let out of outputs.audio) out[i] = sample
    }
  }
}
