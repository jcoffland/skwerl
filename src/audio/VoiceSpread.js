// A different value in every voice: the thing that makes a Voice Stack sound
// like more than one copy of the same note.  Spreads `min`..`max` evenly across
// the stack it sits in, so the first voice of each stack gets `min` and the
// last gets `max` -- patch it into detune, pan, or a filter cutoff.
//
// With no stack it spreads across the domain's own voices instead, which is
// what you want for a per-note offset on a plain polyphonic patch.
//
// It is also how an otherwise-mono chain is made to run per voice.  Being
// `perVoice`, it joins a voice domain it feeds, and ordinary forward taint
// carries whatever it drives along with it -- so patching one into a plain LFO
// is what turns that LFO per-voice (see engine/VoiceDomains.js).
export default class VoiceSpread {
  static get config() {
    return {
      name:     'Voice Spread',
      cat:      'voice',
      perVoice: true,
      width:    2,
      height:   1,

      inputs: {
        min: {type: 'signal', min: -1, max: 1, default: -1},
        max: {type: 'signal', min: -1, max: 1, default: 1},
      },

      outputs: {signal: {type: 'signal'}},
      ui: [
        {input: 'min', ui: 'knob', label: 'min'},
        {input: 'max', ui: 'knob', label: 'max', l: 1},
      ],
    }
  }


  process(inputs, outputs, ctx) {
    // The group to spread over: the stack, or the whole domain without one.
    // Modulo, because the pool holds release slots past its polyphony limit.
    const n = 1 < ctx.stack ? ctx.stack : ctx.nVoices

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const t   = 1 < n ? (vo % n) / (n - 1) : 0.5
      const lo  = inputs.min[vo]
      const hi  = inputs.max[vo]
      const out = outputs.signal[vo]

      for (let s = 0; s < _BLOCK_; s++) out[s] = lo[s] + (hi[s] - lo[s]) * t
    }
  }
}
