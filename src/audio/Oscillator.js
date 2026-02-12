class Oscillator {
  constructor() {
    this.phase    = 0
    this.lastGate = 0

    this.inputs = {
      freq:  {},
      phase: {},
      gate:  {},
      type: {
        kind:    'enum',
        choices: ['sine', 'saw', 'square', 'triangle', 'esaw', 'psine'],
        default: 'sine'
      }
    }
    this.outputs = {audio: {kind: 'audio'}}

    this.analyze()
  }


  sample(phase) {
    switch (this.inputs.type.value) {
    case 'sine':     return Math.sin(2 * Math.PI * phase)
    case 'saw':      return 1 - 2 * phase
    case 'square':   return 0.5 < phase ? 1 : -1
    case 'triangle': return 1 - 4 * Math.abs(0.5 - phase)

    case 'esaw':
      const curve = 3
      return 1 - (Math.exp(curve * phase) - 1) / (Math.exp(curve) - 1) * 2

    case 'psine':
      const x = (phase * 2) - 1
      return -4 * x * (1 - Math.abs(x))

    default: return 0
    }
  }


  analyze() {
    if (this.analysis != undefined) {
      this.snapshot = this.analysis.map(values => {
        if (!values.length) return null
        return values.reduce((s, v) => s + v, 0) / values.length
      })
    }

    this.analysis = Array.from({length: 128}, () => [])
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
      if (1 <= this.phase) {
        this.phase %= 1
        this.analyze()
      }

      // Sample
      const sample = this.sample(phase)
      for (let out of outputs.audio) out[i] = sample

      // Analyze
      this.analysis[Math.min(Math.floor(this.phase * 128), 127)].push(sample)
    }
  }
}


export default Oscillator