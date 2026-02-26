export default class Constant {
  static get config() {
    return {
      width:   1,
      height:  1,
      inputs:  {
        value: {
          ui:      'knob',
          default: 1,
          min:     -10000,
          max:     10000
        }
      },
      outputs: {value: {ui: 'knob'}}
    }
  }


  process(inputs, outputs, ctx) {
    outputs.value.set(inputs.value)
  }
}
