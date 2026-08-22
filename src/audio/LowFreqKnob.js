export default class LowFreqKnob {
  static get config() {
    return {
      width:   1,
      height:  1,
      inputs:  {
        freq: {
          scale:   'log',
          type:    'signal',
          min:     0.01,
          max:     20,
          default: 4,
          format:  'freq',
        }
      },
      outputs: {freq: {}},
      ui: [{input: 'freq', ui: 'knob'}],
    }
  }


  process(inputs, outputs, ctx) {
    // A passthrough is as constant as what it passes -- see FreqKnob
    outputs.freq.constant = inputs.freq.constant

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      for (let i = 0; i < outputs.freq[vo].length; i++)
        outputs.freq[vo][i] = inputs.freq[vo][i]
    }
  }
}
