export default class BPMIn {
  static get config() {
    return {
      outputs: {bpm: {type: 'signal'}},

    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++)
      if (ctx.voices[vo].active)
        outputs.bpm[vo].set(ctx.bpm)
  }
}
