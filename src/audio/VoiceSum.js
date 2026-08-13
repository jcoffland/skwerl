// Poly->mono collapse node.  Sums the active voices of its input into voice 0
// so everything downstream runs mono (the shared effect tail runs once, not
// per-voice).  Tainted into the source's voice domain but marked `collapse`,
// so analyzeDomains treats it as a taint sink and downstream reverts to the
// global pool, reading voice 0 via the existing cross-pool (srcMono) broadcast.
export default class VoiceSum {
  static get config() {
    return {
      name:     'Voice Sum',
      cat:      'voice',
      collapse: true,
      width:    1,
      height:   1,

      inputs: {
        audio: {type: 'audio', bypass: 'audio'},
        gain:  {type: 'scalar', default: 1, min: 0, max: 2},
      },
      outputs: {audio: {type: 'audio'}},
      ui: [{ui: 'knob', input: 'gain'}],
    }
  }


  process(inputs, outputs, ctx) {
    const g   = inputs.gain[0]
    const out = outputs.audio[0]

    for (let ch = 0; ch < _CHS_; ch++) out[ch].fill(0)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue
      const input = inputs.audio[vo]

      for (let ch = 0; ch < _CHS_; ch++)
        for (let s = 0; s < _BLOCK_; s++)
          out[ch][s] += input[ch][s] * g
    }
  }
}
