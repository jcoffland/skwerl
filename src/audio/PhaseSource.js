export default class PhaseSource {
  constructor(ctx) {
    this.phase = new Float32Array(ctx.voices.length)
  }


  static get config() {
    return {
      name:    'Phase',
      cat:     'i/o',
      width:   1,
      height:  1,
      inputs:  {freq:  {}},
      outputs: {phase: {}},
      ui: [{ui: 'icon', icon: 'Ban'}],
    }
  }


  // Per-voice phase ramp integrating the freq signal (Hz); 0 when unconnected
  process(inputs, outputs, ctx) {
    const freq = inputs.freq
    const out  = outputs.phase
    const nv   = ctx.voices.length

    if (!freq.connected) {
      for (let vo = 0; vo < nv; vo++) out[vo].fill(0)
      return
    }

    const inv = 1 / ctx.rate

    for (let vo = 0; vo < nv; vo++) {
      const f = freq[vo]
      const o = out[vo]
      let p   = this.phase[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        o[s] = p
        p   += f[s] * inv
        p   -= Math.floor(p)
      }

      this.phase[vo] = p
    }
  }
}
