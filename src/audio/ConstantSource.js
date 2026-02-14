export default class ConstantSource {
  constructor(config) {
    this.value = 0
    config.outputs = {value: {kind: 'control'}}
  }

  process(inputs, outputs, ctx) {
    outputs.value.fill(this.value)
  }
}
