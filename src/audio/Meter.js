export default class Meter {
  constructor(ctx) {
    this.levels = new Float32Array(ctx.voices.length * _CHS_)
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
      ui: [{ui: 'meter', state: 'levels', l: 0, t: 0, r: 0, b: 0}]
    }
  }


  update(config, ctx) {ctx.update(config.state.levels._index, this.outbuf)}


  process(inputs, outputs, ctx) {
    this.levels.fill(0)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      for (let ch = 0; ch < _CHS_; ch++) {
        const block = inputs.audio[vo][ch]
        outputs.audio[vo][ch].set(block)

        let sum = 0
        for (let i = 0; i < _BLOCK_; i++)
          sum += block[i] * block[i]

        this.levels[ch] += Math.sqrt(sum / _BLOCK_)
      }
    }

    const scale = 1 / Math.sqrt(ctx.voices.length)
    for (let ch = 0; ch < _CHS_; ch++)
      this.levels[ch] *= scale
  }
}
