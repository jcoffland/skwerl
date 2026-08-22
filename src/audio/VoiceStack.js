// Multiplies the voices of the domain it sits in.  Everything downstream runs
// `stack` times per voice, so one held note becomes a stack of copies -- and a
// Voice Spread is what makes the copies differ (detune, pan, drift), while a
// Voice Sum in `stack` mode folds them back down.
//
// It is a domain adapter rather than a DSP node.  The replication is done by
// the voice map: this component runs in the WIDER domain and reads its input
// from the narrower one, where each destination voice resolves to its parent
// (see VoicePool.voiceMap).  So `process` only has to pass its input along --
// by the time it sees it, every copy is already there.
//
// Put it where the voice BEGINS, not where the audio ends up:
//
//   MIDI In.freq -> Voice Stack.signal -> Phase Gen.freq -> ... -> Voice Sum
//
// so the oscillators themselves are per stack voice and a Voice Spread can
// detune them.  Stacking after the oscillator would only make identical copies,
// which is level and nothing else.  The `audio` pair is there for the same
// trick on a sample or an input.
//
// The stack count is structural: it decides how wide the domain is, and so how
// much everything downstream allocates.  That makes it a face value rather than
// a wired input -- changing it re-analyzes the graph and rebuilds what follows.
export default class VoiceStack {
  static get config() {
    return {
      name:       'Voice Stack',
      cat:        'voice',
      voiceStack: true,
      width:      1,
      height:     1,

      inputs: {
        // One port for either: it carries whatever it is given, and the output
        // follows it (see portType).  It used to be a signal pair and an audio
        // pair, which is two of everything to declare, wire and look at.
        signal: {type: 'auto', bypass: 'signal'},
        stack: {
          type: 'scalar', port: false, structural: true,
          min: 1, max: 16, step: 1, default: 2,
          help: 'Voices per voice',
          format: 'uint',
        },
      },

      outputs: {signal: {type: 'auto', from: 'signal'}},
      ui: [{ui: 'number', input: 'stack', align: 'center'}],
    }
  }


  // What the port carries is whatever it was wired to, so the shape is read off
  // the buffer: a number per voice, one signal per voice, or a channel pair.
  process(inputs, outputs, ctx) {
    const src    = inputs.signal
    const dst    = outputs.signal
    const scalar = typeof src[0] == 'number'
    const audio  = Array.isArray(src[0])

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      if (scalar) dst[vo] = src[vo]
      else if (!audio) dst[vo].set(src[vo])
      else for (let ch = 0; ch < _CHS_; ch++) dst[vo][ch].set(src[vo][ch])
    }
  }
}
