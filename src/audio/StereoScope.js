import FastResample from '../algo/FastResample.js'

const subsamp = 8
const resamp  = new FastResample(subsamp)


export default class StereoScope {
  constructor(ctx) {
    // State: [L_peak, R_peak, M_lvl, S_lvl, Phase]
    this.voices = new Float32Array(ctx.voices.length * 5)
    this.bytes  = new Uint8Array(this.voices.buffer)
    this.audio  = new Float32Array(4096 / subsamp + 1)
    this.data   = new Uint8Array(this.audio.buffer)
    this.state  = new Array(ctx.voices.length)

    this.writeIdx = 1

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      this.state[vo] = {
        peaks:   new Float32Array(_CHS_),
        sampbuf: [new Float32Array(subsamp), new Float32Array(subsamp)],
        count:   [0, 0],
        mPeak:   0,
        sPeak:   0,
        corr:    0
      }
    }
  }


  static get config() {
    return {
      cat:    'display',
      width:  2,
      height: 2,
      resize: {minX: 1, maxX: 20, minY: 1, maxY: 20},

      inputs:  {audio: {type: 'audio', bypass: 'audio'}},
      state:   {scope: {}, audio: {}},
      outputs: {audio: {type: 'audio'}},

      ui: [
        {
          ui:    'goniometer',
          state: 'audio',
          x: 0, y: 0, w: 0, h: 0
        }
      ]
    }
  }


  update(config, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const state = this.state[vo]
      const i = vo * 5

      // Pack state for UI
      this.voices[i + 0] = state.peaks[0] || 0
      this.voices[i + 1] = state.peaks[1] || 0
      this.voices[i + 2] = state.mPeak
      this.voices[i + 3] = state.sPeak
      this.voices[i + 4] = state.corr

      // Decay peak values for visual fall-off
      for (let ch = 0; ch < _CHS_; ch++) state.peaks[ch] *= 0.92
      state.mPeak *= 0.92
      state.sPeak *= 0.92
    }

    ctx.update(config.state.scope._index, this.bytes)
    ctx.update(config.state.audio._index, this.data)
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue
      const state = this.state[vo]

      // Accumulators for Correlation (Phase) math
      let dotProd = 0
      let normL   = 0
      let normR   = 0

      for (let s = 0; s < _BLOCK_; s++) {
        // Copy audio and track peaks
        for (let ch = 0; ch < _CHS_; ch++) {
          const val = inputs.audio[vo][ch][s]
          outputs.audio[vo][ch][s] = val
          state.peaks[ch] = Math.max(state.peaks[ch], Math.abs(val))

          // Downsample last voice for Lissajous display
          if (ctx.lastVoice == vo) {
            state.sampbuf[ch][state.count[ch]] = val
            if (++state.count[ch] == subsamp) {
              const samp      = resamp.cubic(state.sampbuf[ch], 1)
              state.count[ch] = 0

              this.audio[this.writeIdx] = samp
              if (++this.writeIdx == this.audio.length) this.writeIdx = 1
              this.audio[0] = this.writeIdx
            }
          }
        }

        // Mid/Side and Correlation require at least 2 channels (Stereo)
        if (2 <= _CHS_) {
          const l = inputs.audio[vo][0][s]
          const r = inputs.audio[vo][1][s]

          // M/S Peak Tracking
          const m = (l + r) * 0.707
          const b = (l - r) * 0.707
          state.mPeak = Math.max(state.mPeak, Math.abs(m))
          state.sPeak = Math.max(state.sPeak, Math.abs(b))

          // Correlation (Phase) Data
          dotProd += l * r
          normL   += l * l
          normR   += r * r
        }
      }

      // Finalize Correlation coefficient for this block (-1 to +1)
      if (2 <= _CHS_) {
        const denom = Math.sqrt(normL * normR)
        state.corr = 1e-9 < denom ? dotProd / denom : 1.0

      } else state.corr = 1.0 // Mono is always perfectly correlated
    }
  }
}
