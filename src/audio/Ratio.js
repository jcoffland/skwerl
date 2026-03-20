export default class Ratio {
  static get config() {
    return {
      width:  1,
      height: 1,
      inputs: {
        signal: {},
        numer: {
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
          ui:       'ratio',
          numer:    'numer',
          denom:    'denom',
          format:   'uint',
          x: 0.05, y: 0, w: 1.05
        },
      ]
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const scale = inputs.numer[vo] / inputs.denom[vo]
      for (let s = 0; s < _BLOCK_; s++)
        outputs.signal[vo][s] = inputs.signal[vo][s] * scale
    }
  }
}
