export default class RingMod {
  static get config() {
    return {
      cat:    'fx',
      width:  1,
      height: 1,

      inputs: {
        audio:   {type: 'audio', bypass: 'audio'},
        carrier: {type: 'audio'}, // External Carrier
        mix: {
          type:    'signal',
          min:     0,
          max:     1,
          default: 1
        },
      },

      outputs: {audio: {type: 'audio'}},
      ui: [{input: 'mix', ui: 'knob', title: 'Wet/dry'}]
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      for (let s = 0; s < _BLOCK_; s++) {
        const mix = inputs.mix[vo][s]

        for (let ch = 0; ch < _CHS_; ch++) {
          const carrier = inputs.carrier[vo][ch][s]
          const sample  = inputs.audio[vo][ch][s]
          outputs.audio[vo][ch][s] = sample + (sample * carrier - sample) * mix
        }
      }
    }
  }
}
