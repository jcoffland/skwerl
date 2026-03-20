export default class Button {
  static get config() {
    return {
      width:  1,
      height: 1,
      inputs: {
        button: {
          type:    'scalar',
          min:     0,
          max:     1,
          default: 0,
        }
      },
      outputs: {signal: {}},
      ui: [{ui: 'button', input: 'button'}]
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++)
      if (ctx.voices[vo].active)
        outputs.signal[vo].fill(inputs.button[vo])
  }
}
