// Keyboard tracking: scales `signal` by how far the played note's `freq` sits
// from `root`.  A semitone difference *is* a frequency ratio, so nothing leaves
// the frequency domain -- out = signal * (freq / root) ^ amount.  `amount` is
// the tracking exponent: 0 ignores the note, 1 tracks it fully (an octave up
// doubles), negative inverts.  Unwired, `freq` follows the voice's own note, so
// tracking a filter needs nothing patched.  The Sampler pitches a sample the
// same way.
import {noteToFreq} from '../engine/note.js'


export default class KeyTrack {
  static get config() {
    return {
      name:   'Key Track',
      cat:    'note',
      width:  1,
      height: 1,
      inputs: {
        signal: {type: 'signal', bypass: 'signal'},
        freq:   {type: 'signal'},
        root:   {type: 'scalar', min: 0, max: 127, step: 1, default: 60,
          format: 'note'},
        amount: {type: 'signal', min: -1, max: 2, default: 1,
          format: 'percent'},
      },
      outputs: {signal: {type: 'signal'}},
      ui: [
        {input: 'amount', ui: 'knob', label: ' ',
          l: 0, t: 0, h: 0.6},
        {input: 'root', ui: 'number', align: 'center',
          l: 0, b: 0, h: 0.4},
      ],
    }
  }


  process(inputs, outputs, ctx) {
    const freqConn = inputs.freq.connected

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const signal = inputs.signal[vo]
      const freq   = freqConn ? inputs.freq[vo] : ctx.voices[vo].freq
      const amount = inputs.amount[vo]
      const out    = outputs.signal[vo]

      // A VoiceSet's voice carries no note bundle -- only a note source's pool
      // has one -- so where two of them met downstream there is no note here
      // to follow, and an unwired `freq` has nothing to track
      if (!freq) {out.set(signal); continue}

      const root = noteToFreq(inputs.root[vo])

      // pow is dear and both operands hold steady while a note sustains
      let lastFreq = NaN, lastAmount = NaN, ratio = 1

      for (let s = 0; s < _BLOCK_; s++) {
        if (freq[s] != lastFreq || amount[s] != lastAmount) {
          lastFreq   = freq[s]
          lastAmount = amount[s]
          // No note (a voice yet to sound, or an unwired source) tracks nothing
          ratio      = 0 < lastFreq ? Math.pow(lastFreq / root, lastAmount) : 1
        }

        out[s] = signal[s] * ratio
      }
    }
  }
}
