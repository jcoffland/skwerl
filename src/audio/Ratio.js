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
          format:  'uint',
        },
        denom: {
          type:    'scalar',
          step:    1,
          min:     1,
          max:     100,
          default: 1,
          format:  'uint',
        }
      },
      outputs: {signal: {}},
      ui: [
        {input: 'numer', ui: 'number', align: 'right',
          fontSize: '10pt', l: 0.03, t: 0, w: 0.44},
        {ui: 'label', text: ':', align: 'center', fontSize: '10pt',
          l: 0.47, t: 0, w: 0.1},
        {input: 'denom', ui: 'number', align: 'left',
          fontSize: '10pt', l: 0.57, t: 0, w: 0.43},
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
