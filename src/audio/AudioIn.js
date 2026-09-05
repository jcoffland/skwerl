export default class AudioIn {
  static get config() {
    return {
      name:    'Audio In',
      cat:     'i/o',
      width:   1,
      height:  1,
      outputs: {audio: {type: 'audio'}},
      ui: [{ui: 'icon', icon: 'Mic'}],
    }
  }


  process(inputs, outputs, ctx) {
    for (let ch = 0; ch < _CHS_; ch++) {
      const buf = ctx.inputs[0][ch]
      if (buf) outputs.audio[0][ch].set(buf)
    }
  }
}
