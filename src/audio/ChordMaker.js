import {groupSize}          from '../algo/spread.js'
import {defaults, laneVals} from '../algo/chord.js'

// A chord out of one note: every voice of the stack it sits in takes its own
// semitone offset and its own share of the velocity.  Put it after the Voice
// Stack, where the copies already are --
//
//   MIDI In.freq -> Voice Stack.signal -> Chord Maker.freq -> Phase Gen.freq
//
// -- and it reads `ctx.stack` for how many voices make up one note.  Before the
// stack there is nothing to spread a chord across, so it passes through.
export default class ChordMaker {
  constructor() {
    this.data = null
    this.reset()
  }


  static get config() {
    return {
      name:   'Chord Maker',
      cat:    'note',
      width:  2,
      height: 1,
      resize: {minX: 2, minY: 1, maxX: 12, maxY: 8},

      inputs: {
        freq: {type: 'signal', bypass: 'freq'},
        vel:  {type: 'signal', bypass: 'vel'},
      },

      outputs: {
        freq: {type: 'signal'},
        vel:  {type: 'signal'},
      },

      // A value per voice of the stack, edited from the face through the `edit`
      // command.  Entries past the current voice count are kept, so losing
      // stack voices and getting them back is not destructive.
      data: defaults(),

      // The grid answers to a name of its own, as every element does; what it
      // draws is the component's own data, above
      state: {chords: {}},

      ui: [{state: 'chords', ui: 'chordgrid', l: 0, t: 0, r: 0, b: 0}],
    }
  }


  reset() {
    this.n     = 0            // the voice count the lanes were worked out for
    this.ratio = [1]
    this.vel   = [1]
  }


  onEdit(config) {
    this.data = config.data
    this.n    = 0             // recomputed on the next block
  }


  // pow is dear and an offset only moves when the user does
  _build(n) {
    this.n     = n
    this.ratio = laneVals(this.data, 'pitch', n).map(p => Math.pow(2, p / 12))
    this.vel   = laneVals(this.data, 'vel', n)
  }


  process(inputs, outputs, ctx) {
    const n = groupSize(ctx)
    if (n != this.n) this._build(n)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      // Modulo, because the pool holds release slots past its polyphony limit
      const i     = vo % n
      const ratio = this.ratio[i]
      const scale = this.vel[i]
      const freq  = inputs.freq[vo]
      const vel   = inputs.vel[vo]
      const oFreq = outputs.freq[vo]
      const oVel  = outputs.vel[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        oFreq[s] = freq[s] * ratio
        oVel[s]  = vel[s] * scale
      }
    }
  }
}
