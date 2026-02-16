export default class FreqShift {
  get config() {
    return {
      width:   1,
      height:  1,
      inputs:  {
        freq: {},
        cents: {
          kind:    'control',
          label:   'F',
          min:     -4 * 1200,
          max:      4 * 1200,
          step:    1,
          default: 0,
          format:  'int'
        }
      },
      outputs: {freq: {kind: 'control'}},
    }
  }


  process(inputs, outputs, ctx) {
    for (let i = 0; i < outputs.freq.length; i++)
      outputs.freq[i] = inputs.freq[i] * Math.pow(2, inputs.cents[i] / 1200)
  }
}
