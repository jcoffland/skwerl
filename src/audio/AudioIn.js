export default class AudioIn {
  static get config() {
    return {
      outputs: {audio: {type: 'audio'}},

    }
  }


  process(inputs, outputs, ctx) {
    for (let ch = 0; ch < _CHS_; ch++) {
      const buf = ctx.inputs[0][ch]
      if (buf) outputs.audio[0][ch].set(buf)
    }
  }
}
