class ConstantSource {
  constructor(data) {
    this.value = data.value || 0

    this.inputs  = {}
    this.outputs = {value: {kind: 'control'}}
  }

  process(inputs, outputs, ctx) {
    outputs.value.fill(this.value)
  }
}


export default ConstantSource