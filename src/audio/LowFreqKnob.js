export default class LowFreqKnob {
  static get config() {
    return {
      width:   1,
      height:  1,
      inputs:  {
        freq: {
          ui:      'knob',
          label:   'Freq',
          scale:   'log',
          type:    'signal',
          min:     0.01,
          max:     20,
          default: 4,
          format:  'freq'
        }
      },
      outputs: {freq: {}},
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices; vo++) {
      for (let i = 0; i < outputs.freq[vo].length; i++)
        outputs.freq[vo][i] = inputs.freq[vo][i]
    }
  }
}
