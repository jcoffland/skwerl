import {spreadValues, groupSize, MODES, MODE_LABELS, defaults}
  from '../algo/spread.js'

// A different value in every voice: the thing that makes a Voice Stack sound
// like more than one copy of the same note.  One value per voice of the stack
// it sits in -- patch it into detune, pan, or a filter cutoff.
//
// With no stack there is nothing to spread across, so it is one bar and that
// value goes to every voice.
//
// The values themselves are a mode over however many voices there turn out to
// be (see algo/spread.js), drawn and edited on the face as a bar per voice.
// The range is fixed at -1..1, or 0..1 in unipolar: scaling is what the Math
// and Ratio components are for, and a spread that carried its own would have
// to be modulated to be worth anything.
//
// It is also how an otherwise-mono chain is made to run per voice.  Being
// `perVoice`, it joins a voice domain it feeds, and ordinary forward taint
// carries whatever it drives along with it -- so patching one into a plain LFO
// is what turns that LFO per-voice (see engine/VoiceDomains.js).
export default class VoiceSpread {
  constructor() {
    this.data = {}
    this.vals = [0]
    this.n    = 0             // the group the values were computed for
  }


  static get config() {
    return {
      name:     'Voice Spread',
      cat:      'voice',
      perVoice: true,
      width:    2,
      height:   1,

      inputs:  {},
      outputs: {signal: {type: 'signal'}},

      // Persistent, edited via the `edit` command.  A fixed mode needs nothing
      // but its name; `values` is free mode's own, and entries past the voice
      // count are kept, so losing voices and getting them back is not
      // destructive.  `seed` is the one thing a random mode remembers, which is
      // what Refresh moves.
      data: defaults(),

      // The bars answer to a name of their own, as every element does; what
      // they draw is the component's own data, above
      state: {spread: {}},

      ui: [{state: 'spread', ui: 'spread', media: ['seq'],
        l: 0, t: 0, r: 0, b: 0}],

      controls: [
        {path: ['mode'], label: 'Mode', ui: 'select', labels: MODE_LABELS,
          choices: MODES.map(m => m.key)},
        {path: ['bipolar'], label: 'Bipolar', ui: 'toggle'},
      ],
    }
  }


  onEdit(config) {
    this.data = config.data
    this.n    = 0            // recomputed on the next block
  }


  process(inputs, outputs, ctx) {
    const n = groupSize(ctx)

    if (n != this.n) {
      this.n    = n
      this.vals = spreadValues(this.data, n)
    }

    // One value per voice, held for the block, so consumers may hoist on it
    outputs.signal.constant = true

    // Modulo, because the pool holds release slots past its polyphony limit
    for (let vo = 0; vo < ctx.voices.length; vo++)
      if (ctx.voices[vo].active) outputs.signal[vo].fill(this.vals[vo % n])
  }
}
