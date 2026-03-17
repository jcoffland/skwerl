export default class Meter {
  constructor(ctx) {
    this.levels = new Float32Array(ctx.voices * _CHS_)
    this.outbuf = new Uint8Array(this.levels.buffer)
  }


  static get config() {
    return {
      cat:    'display',
      width:   1,
      height:  2,
      resize:  {minX: 1, maxX: 4, minY: 1, maxY: 6},
      inputs:  {audio: {type: 'audio', bypass: 'audio'}},
      outputs: {audio: {type: 'audio'}},
      state:   {levels: {}},
      ui: [{ui: 'meter', state: 'levels', w: 0, h: 0}]
    }
  }


  update(config, ctx) {ctx.update(config.state.levels._index, this.outbuf)}


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices; vo++)
      for (let ch = 0; ch < _CHS_; ch++) {
        const block = inputs.audio[vo][ch]
        outputs.audio[vo][ch].set(block)

        let sum = 0
        for (let i = 0; i < _BLOCK_; i++)
          sum += block[i] * block[i]

        const rms = Math.sqrt(sum / _BLOCK_)
        this.levels[vo * ctx.voices + ch] = rms
      }
  }
}
