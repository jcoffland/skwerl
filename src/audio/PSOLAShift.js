import PSOLA        from '../algo/PSOLA.js'
import PitchTracker from '../algo/PitchTracker.js'


// TD-PSOLA pitch shift.  The pitch is tracked ONCE, on the mono sum, and
// both channels are shifted by the same fractional period -- per-channel
// detection would let the sides of a stereo pair drift apart, and an integer
// autocorrelation lag is nowhere near a period accurate enough to place
// grains with.
export default class PSOLAShift {
  constructor(ctx) {
    this.trackers = new Array(ctx.voices.length)
    this.voices   = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      // 600Hz ceiling: a momentary latch onto a harmonic or a cymbal would
      // comb everything at 2x that -- the squeal Praat bounds its pitch
      // range against
      this.trackers[vo] = new PitchTracker(ctx.rate, 60, 600)
      this.voices[vo]   = new Array(_CHS_)
      for (let ch = 0; ch < _CHS_; ch++)
        this.voices[vo][ch] = new PSOLA()
    }

    this.mono  = new Float32Array(_BLOCK_)
    this.held  = new Float32Array(ctx.voices.length)
    this.coast = new Uint8Array(ctx.voices.length)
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
          label:   'Pitch',
          format:  'semitones',
        },
      },

      outputs: {audio: {type: 'audio'}},

      ui: [{input: 'pitch', ui: 'knob', l: 0, t: 0}]
    }
  }


  reset() {
    for (const t of this.trackers) t.reset()
    for (const chs of this.voices)
      for (const p of chs) p.reset()
  }


  process(inputs, outputs, ctx) {
    const mono = this.mono

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const tracker = this.trackers[vo]
      const audio   = inputs.audio[vo]

      if (ctx.voices[vo].isNew) {
        tracker.reset()
        for (const p of this.voices[vo]) p.reset()
        this.held[vo]  = 0
        this.coast[vo] = 0
      }

      for (let s = 0; s < _BLOCK_; s++) {
        let sum = 0
        for (let ch = 0; ch < _CHS_; ch++) sum += audio[ch][s]
        mono[s] = sum / _CHS_
      }
      tracker.push(mono)

      // Voicing with hysteresis: a brief dropout coasts on the held period
      // so the shift never flaps, but a real unpitched stretch passes 0 and
      // flows through PSOLA's grid as identity -- Praat's policy.  Shifting
      // it at a held period instead granulates the material and a mix
      // squeals at twice the last vocal note.
      if (tracker.period) {
        this.held[vo]  = tracker.period
        this.coast[vo] = 8              // ~21ms of benefit of the doubt
      } else if (this.coast[vo]) this.coast[vo]--
      const period = this.coast[vo] ? this.held[vo] : 0

      for (let ch = 0; ch < _CHS_; ch++)
        this.voices[vo][ch].process(audio[ch], outputs.audio[vo][ch],
          inputs.pitch[vo], period)
    }
  }
}
