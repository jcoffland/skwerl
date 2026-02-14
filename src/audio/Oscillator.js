export default class Oscillator {
  constructor(config) {
    this.config   = config
    this.phase    = 0
    this.lastGate = 0
    this.lastType = undefined

    this.signal   = new Float32Array(128)
    this.sigBytes = new Uint8Array(this.signal.buffer)

    config.inputs = {
      freq:  {},
      phase: {},
      gate:  {},
      type: {
        kind:    'enum',
        choices: ['sine', 'saw', 'square', 'triangle', 'esaw', 'psine'],
        default: 'sine'
      }
    }

    config.outputs = {audio:  {kind: 'audio'}}
    config.state   = {signal: {kind: 'signal'}}

    this.type = config.inputs.type
  }


  sample(phase) {
    switch (this.type.value) {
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


  update(ctx) {
    if (this.lastType != this.type.value) {
      this.lastType = this.type.value

      for (let i = 0; i < this.signal.length; i++)
        this.signal[i] = this.sample(i / (this.signal.length - 1))

      ctx.update(this.config.state.signal.index, this.sigBytes)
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
      if (1 <= this.phase) this.phase %= 1

      // Sample
      const sample = this.sample(phase)
      for (let out of outputs.audio) out[i] = sample
    }
  }
}
