export default class BPMIn {
  static get config() {
    return {
      name:    'BPM In',
      cat:     'i/o',
      width:   1,
      height:  1,
      outputs: {bpm: {type: 'signal'}},
      ui: [{ui: 'icon', name: 'BPMOut'}],
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++)
      if (ctx.voices[vo].active)
        outputs.bpm[vo].set(ctx.bpm[0])
  }
}
