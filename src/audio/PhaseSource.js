class PhaseSource {
  constructor() {
    this.phase   = 0
    this.inputs  = {freq: {}}
    this.outputs = {phase: {}}
  }


  process(inputs, outputs, ctx) {
    for (let i = 0; i < outputs.phase.length; i++) {
      outputs.phase[i] = this.phase
      this.phase += inputs.freq[i] / ctx.rate

      while (1 <= this.phase) this.phase -= 1
      while (this.phase < 0) this.phase += 1
    }
  }
}


export default PhaseSource