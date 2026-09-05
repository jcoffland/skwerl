export default class PhaseIn {
  static get config() {
    return {
      name:    'Phase In',
      cat:     'i/o',
      width:   1,
      height:  1,
      outputs: {phase: {type: 'signal'}},
      ui: [{ui: 'icon', icon: 'PhaseOut'}],
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++)
      if (ctx.voices[vo].active)
        outputs.phase[vo].set(ctx.phase)
  }
}
