export default class PhaseSource {
  constructor() {
    this.phase = 0
  }


  static get config() {
    return {
      name:    'Phase',
      cat:     'i/o',
      width:   1,
      height:  1,
      inputs:  {freq:  {}},
      outputs: {phase: {}},
      ui: [{ui: 'icon', name: 'Ban'}],
    }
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
