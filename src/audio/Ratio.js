export default class Ratio {
  static get config() {
    return {
      width:  2,
      height: 1,
      inputs: {
        signal: {},
        num: {
          type:    'scalar',
          step:    1,
          min:     1,
          max:     100,
          default: 1,
        },
        denom: {
          type:    'scalar',
          step:    1,
          min:     1,
          max:     100,
          default: 1,
        }
      },
      outputs: {signal: {}},
      ui: [
        {
          ui:     'knob',
          input:  'num',
          format: 'uint',
          x: 0, y: 0
        },
        {
          ui:     'knob',
          input:  'denom',
          format: 'uint',
          x: 1, y: 0
        }
      ]
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices; vo++) {
      const scale = inputs.num[vo] / inputs.denom[vo]

      for (let s = 0; s < _BLOCK_; s++)
        outputs.signal[vo][s] = inputs.signal[vo][s] * scale
    }
  }
}
