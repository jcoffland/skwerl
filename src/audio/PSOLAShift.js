import FastResample from '../algo/FastResample.js'
import {makeVector} from '../algo/util.js'
import LUT          from '../algo/LUT.js'


/**
 * PSOLA Time-Domain Pitch Shifter
 *
 * Uses autocorrelation pitch detection to find the signal period.
 * Two read heads spaced one period apart crossfade with a Hann window
 * sized to the period. When a read head wraps, it lands on a phase-
 * aligned copy of the waveform — no discontinuity.
 *
 * Falls back to a fixed period when no pitch is detected.
 */
export default class PSOLAShift {
  constructor(ctx) {
    const size   = 4096
    this.size    = size
    this.resamp  = new FastResample(size)
    this.voices  = new Array(ctx.voices.length)

    // Pitch detection
    this.anaSize   = 2048
    this.anaHop    = 512
    this.minPeriod = 48
    this.maxPeriod = 800

    // Hann window LUT indexed 0..1
    this.winLUT = new LUT(
      x => 0.5 * (1 - Math.cos(x * 2 * Math.PI)), 0, 1)

    for (let vo = 0; vo < ctx.voices.length; vo++)
      this.voices[vo] = {
        buf:    makeVector(_CHS_, size),
        ptr:    0,
        phase:  0,
        period: size >> 2,
        anaBuf: new Float32Array(this.anaSize),
        anaPtr: 0,
      }
  }


  static get config() {
    return {
      cat:    'fx',
      width:  1,
      height: 1,

      inputs: {
        audio: {type: 'audio', bypass: 'audio'},
        pitch: {
          type:    'signal',
          min:     -60,
          max:      60,
          default:  0,
          label:   'Pitch'
        },
      },

      outputs: {audio: {type: 'audio'}},

      ui: [{input: 'pitch', ui: 'knob', format: 'semitones', l: 0, t: 0}]
    }
  }


  detectPeriod(buf, len) {
    const min = this.minPeriod
    const max = Math.min(this.maxPeriod, len >> 1)

    // Energy at lag 0
    let r0 = 0
    for (let i = 0; i < len; i++) r0 += buf[i] * buf[i]
    if (r0 < 1e-8) return 0

    // Find first strong peak after zero crossing
    let crossed = false
    let bestLag = 0
    let bestVal = 0

    for (let lag = min; lag <= max; lag++) {
      let sum = 0
      for (let i = 0; i < len - lag; i++) sum += buf[i] * buf[i + lag]

      if (!crossed && sum < 0) crossed = true

      if (crossed && sum > bestVal) {
        bestVal = sum
        bestLag = lag
      }

      if (crossed && bestLag > 0 && sum < bestVal * 0.9) break
    }

    if (bestVal < r0 * 0.3) return 0

    return bestLag
  }


  process(inputs, outputs, ctx) {
    const size = this.size
    const mask = this.resamp.mask

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const voice = this.voices[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        // Feed analysis buffer (mono, ch0)
        voice.anaBuf[voice.anaPtr++] = inputs.audio[vo][0][s]

        if (voice.anaPtr >= this.anaSize) {
          const detected = this.detectPeriod(voice.anaBuf, this.anaSize)
          if (detected) voice.period = detected

          voice.anaBuf.copyWithin(0, this.anaHop)
          voice.anaPtr = this.anaSize - this.anaHop
        }

        const period = voice.period

        // Crossfade gains from phase position within period
        const g1 = this.winLUT.get((voice.phase / period) % 1)
        const g2 = 1 - g1

        for (let ch = 0; ch < _CHS_; ch++) {
          voice.buf[ch][voice.ptr] = inputs.audio[vo][ch][s]

          // Two read heads: phase offset and phase + period offset
          const rd1 = (voice.ptr - voice.phase + size * 2) % size
          const rd2 = (voice.ptr - voice.phase - period + size * 2) % size

          const out1 = this.resamp.cubic(voice.buf[ch], rd1)
          const out2 = this.resamp.cubic(voice.buf[ch], rd2)

          outputs.audio[vo][ch][s] = out1 * g1 + out2 * g2
        }

        // Phase advances at the pitch shift rate
        const pitch = inputs.pitch[vo][s]
        const rate  = 1 - Math.pow(2, pitch / 12)
        voice.phase += rate

        // Wrap within two periods to keep read heads near write head
        const wrap = period * 2
        if (voice.phase >= wrap) voice.phase -= period
        if (voice.phase < 0)    voice.phase += period

        voice.ptr = (voice.ptr + 1) & mask
      }
    }
  }
}
