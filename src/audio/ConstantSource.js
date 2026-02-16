export default class ConstantSource {
  constructor() {
    this.value = 0
  }


  get config() {
    return {outputs: {value: {kind: 'control'}}}
  }


  process(inputs, outputs, ctx) {
    outputs.value.fill(this.value)
  }
}
