export default class MicInput {
  static get config() {
    return {
      width:   1,
      height:  1,
      outputs: {audio: {type: 'audio'}},
    }
  }


  process(inputs, outputs, ctx) {
    for (let ch = 0; ch < ctx.channels; ch++) {
      const buf = ctx.inputs[0][ch]
      if (buf) outputs.audio[0][ch].set(buf)
    }
  }
}
