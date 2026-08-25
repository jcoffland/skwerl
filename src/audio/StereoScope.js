import FastResample from '../algo/FastResample.js'

const subsamp = 4
const resamp  = new FastResample(subsamp)


export default class StereoScope {
  constructor(ctx) {
    this.corr  = new Float32Array(ctx.voices.length)
    this.cbuf  = new Uint8Array(this.corr.buffer)
    this.audio = new Float32Array(4096 / subsamp + 1)
    this.abuf  = new Uint8Array(this.audio.buffer)
    this.state = new Array(ctx.voices.length)

    this.writeIdx = 1

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      this.state[vo] = {
        buf:   [new Float32Array(subsamp), new Float32Array(subsamp)],
        count: [0, 0],
        corr:  0
      }
    }
  }


  static get config() {
    return {
      cat:    'display',
      sink:   true,
      width:  2,
      height: 2,
      resize: {minX: 1, maxX: 20, minY: 1, maxY: 20},
      // Its face opens in the bottom panel, laid out as the component resized
      // to it: the plot takes the room, the correlation bar under it stays the
      // quarter cell it is here (see PanelFace.vue)
      expand: true,

      inputs:  {audio: {type: 'audio', bypass: 'audio'}},
      state:   {corr:  {}, audio: {}},

      ui: [
        {
          ui:    'goniometer',
          state: 'audio',
          title: 'Stereo Lissajous plot',
          l: 0, t: 0, r: 0, b: 0.25
        },
        {
          ui:    'barMeter',
          state: 'corr',
          labels: ['-1', '0', '+1'],
          min: -1, max: 1,
          title: 'Stereo correlation',
          l: 0, b: 0, r: 0, h: 0.25
        }
      ]
    }
  }


  update(config, ctx) {
    ctx.update(config.state.corr._index,  this.cbuf)
    ctx.update(config.state.audio._index, this.abuf)
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue
      const state = this.state[vo]

      let dotProd = 0
      let normL   = 0
      let normR   = 0

      for (let s = 0; s < _BLOCK_; s++) {
        for (let ch = 0; ch < _CHS_; ch++) {
          // Get sample
          const val = inputs.audio[vo][ch][s]

          // Downsample last voice for Lissajous display
          if (ctx.lastVoice == vo) {
            state.buf[ch][state.count[ch]] = val

            if (++state.count[ch] == subsamp) {
              const samp      = resamp.cubic(state.buf[ch], 1)
              state.count[ch] = 0

              this.audio[this.writeIdx] = samp
              if (++this.writeIdx == this.audio.length) this.writeIdx = 1
              this.audio[0] = this.writeIdx
            }
          }
        }

        // Correlation (Phase) Data
        if (2 <= _CHS_) {
          const l  = inputs.audio[vo][0][s]
          const r  = inputs.audio[vo][1][s]
          dotProd += l * r
          normL   += l * l
          normR   += r * r
        }
      }

      if (ctx.lastVoice != vo) continue

      // Finalize Correlation coefficient for this block (-1 to +1)
      if (2 <= _CHS_) {
        const denom = Math.sqrt(normL * normR)
        this.corr[0] = 1e-9 < denom ? dotProd / denom : 1.0

      } else this.corr[0] = 1.0 // Mono is always perfectly correlated
    }
  }
}
