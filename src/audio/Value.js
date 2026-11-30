// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

export default class Value {
  constructor() {
    this.value = new Float32Array(1)
    this.outbuf = new Uint8Array(this.value.buffer)
  }


  static get config() {
    return {
      sink:    true,

      inputs: {
        value: {type: 'signal'},
        format: {
          type: 'enum',
          choices: ['#', 'Hz', 'st', '♫', '%', '⏰︎'],
        },
      },
      state: {value: {}},

    }
  }


  update(config, ctx) {ctx.update(config.state.value._index, this.outbuf)}


  process(inputs, outputs, ctx) {
    this.value[0] = inputs.value[ctx.lastVoice][0]
  }
}
