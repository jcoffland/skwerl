export default class Value {
  constructor() {
    this.value = new Float32Array(1)
    this.outbuf = new Uint8Array(this.value.buffer)
  }


  static get config() {
    return {
      name:    'Value',
      cat:     'display',
      sink:    true,
      width:   1,
      height:  1,
      inputs: {
        value: {type: 'signal'},
        format: {
          type: 'enum',
          choices: ['#', 'Hz', 'st', '♫', '%', '⏰︎'],
        },
      },
      state: {value: {}},
      ui: [
        {
          ui:    'value',
          state: 'value',
          fontSize: '10pt',
          x: 0, y: 0, h: 0.66,
        },
        {
          ui:    'select',
          input: 'format',
          x: 0, y: 0.66, h: 0.25
        },
      ],
    }
  }


  update(config, ctx) {ctx.update(config.state.value._index, this.outbuf)}


  process(inputs, outputs, ctx) {
    this.value[0] = inputs.value[ctx.lastVoice][0]
  }
}
