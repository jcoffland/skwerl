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
        // Structural: it decides which domain the output belongs to, so it is
        // a face value and re-analyzes the graph rather than being wired.
        mode: {
          type: 'enum', port: false, structural: true,
          choices: ['all', 'stack'], default: 'all',
        },
      },
      outputs: {audio: {type: 'audio'}},
      ui: [
        {ui: 'knob', input: 'gain', l: 0, t: 0, w: 1, h: 0.6},
        {ui: 'select', input: 'mode', l: 0, b: 0.1, w: 1, h: 0.25,
          labels: {all: 'All', stack: 'Stack'}},
      ],
    }
  }


  process(inputs, outputs, ctx) {
    const g = inputs.gain[0]

    // `all` folds every voice onto voice 0, which is where a mono domain reads.
    // `stack` folds each stack group onto the first voice OF that group, which
    // is where the level above reads (see VoicePool.voiceMap).
    const n = inputs.mode == 'stack' && 1 < ctx.stack
      ? ctx.stack : ctx.voices.length

    for (let base = 0; base < ctx.voices.length; base += n) {
      const out = outputs.audio[base]
      const end = Math.min(base + n, ctx.voices.length)

      for (let ch = 0; ch < _CHS_; ch++) out[ch].fill(0)

      for (let vo = base; vo < end; vo++) {
        if (!ctx.voices[vo].active) continue
        const input = inputs.audio[vo]

        for (let ch = 0; ch < _CHS_; ch++)
          for (let s = 0; s < _BLOCK_; s++)
            out[ch][s] += input[ch][s] * g
      }
    }
  }
}
