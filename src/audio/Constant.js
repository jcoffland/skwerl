export default class Constant {
  get config() {
    return {
      width:   1,
      height:  1,
      inputs:  {
        value: {
          kind: 'control',
          default: 1,
          min: -10000,
          max: 10000
        }
      },
      outputs: {value: {kind: 'control'}}
    }
  }


  process(inputs, outputs, ctx) {
    outputs.value.set(inputs.value)
  }
}
