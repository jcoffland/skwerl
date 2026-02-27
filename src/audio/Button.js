export default class Button {
  static get config() {
    return {
      width:  1,
      height: 1,
      inputs: {
        button: {
          ui:      'button',
          type:    'scalar',
          min:     0,
          max:     1,
          default: 0,
        }
      },
      outputs: {signal: {}}
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices; vo++)
      outputs.signal[vo].fill(inputs.button[vo])

    if (this.last == inputs.button[0][0]) return
    this.last = inputs.button[0][0]
    console.log(inputs, outputs)
  }
}
