export default class Constant {
  static get config() {
    return {
      width:   1,
      height:  1,
      inputs:  {
        value: {
          default: 1,
          min:     -10000,
          max:     10000
        }
      },
      outputs: {value: {type: 'scalar'}},
      ui: [{ui: 'knob', input: 'value'}]
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++)
      if (ctx.voices[vo].active)
        outputs.value[vo] = inputs.value[vo]
  }
}
