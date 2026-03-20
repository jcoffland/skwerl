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
    let lastCount = -1
    let lastVoice = 0

    // Find last voice
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const voice = ctx.voices[vo]
      if (lastCount < voice.count) {
        lastCount = voice.count
        lastVoice = vo
      }
    }

    this.value[0] = inputs.value[lastVoice][0]
  }
}
