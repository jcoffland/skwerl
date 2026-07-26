export default class TimeKnob {
  static get config() {
    return {
      width:   1,
      height:  1,
      inputs:  {
        value: {
          scale:   'log',
          min:     0,
          max:     8,
          default: 0,
        },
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
