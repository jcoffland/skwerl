import PitchTracker from '../algo/PitchTracker.js'
import {Coast} from '../algo/Shifter.js'
import {PSOLAAnalysis, PSOLAVoice} from '../algo/PSOLA.js'
import {chordOf, defaults} from '../algo/harmony.js'


// One voice sung, a chord heard.  The pitch is tracked, and a copy of the
// audio is laid over it at every offset the chord holds -- all of them the
// singer's own timbre, since PSOLA copies grains rather than resampling them.
// A vocal harmonizer, which is not a vocoder: nothing here imposes the voice
// onto a synth.
//
// An ordinary effect in every structural respect.  It is as wide as whatever
// feeds its audio, it processes each of those voices on its own, and it
// outputs each on its own -- the harmony notes are its own business and never
// the engine's.  So a mono vocal in is a mono harmony out, and a polyphonic
// source gets one harmonized copy per note, which is what any other effect
// would do with one.
//
// One source, one analysis.  Every note of the chord is the same audio at the
// same period, so both halves of the expensive work are done ONCE per voice
// and shared: the pitch tracker (YIN is an FFT a hop) and PSOLA's mark chain,
// which is 95% of what shifting costs.  What is per note is the grain grid
// alone -- a chord of eight runs about 6x faster than eight shifters would,
// and the whole editor drawn about 14x.
//
// The chord is authored, in config.data -- a level per semitone from the sung
// note (see algo/harmony.js).  0 is a unison, so the lead comes back through
// the same grains as the harmony rather than sitting outside it.
//
// Intervals are relative, so this harmonizes in PARALLEL: sing a third above
// and the whole chord moves with you.  For harmony that stays on named chord
// tones while the melody moves against it, quantize the offsets to a key --
// or reach for Auto Tune with a wired `target`, which is the other half of
// this and works on absolute pitches.
export default class Harmonizer {
  constructor(ctx) {
    const voices = ctx.voices.length

    this.trackers = new Array(voices)
    this.coasts   = new Array(voices)
    this.an       = new Array(voices)
    this.notes    = new Array(voices)

    for (let vo = 0; vo < voices; vo++) {
      this.trackers[vo] = new PitchTracker(ctx.rate)
      this.coasts[vo]   = new Coast()
      // The ring and the mark chain, per channel: shared by every note
      this.an[vo] = Array.from({length: _CHS_}, () => new PSOLAAnalysis())
      // A grain grid per note per channel, built as the chord grows into them
      this.notes[vo] = []
    }

    this.chord = []
    this.mono  = new Float32Array(_BLOCK_)
    this.shift = new Float32Array(_BLOCK_)
    this.form  = new Float32Array(_BLOCK_)
    this.wet   = Array.from({length: _CHS_}, () => new Float32Array(_BLOCK_))
  }


  static get config() {
    return {
      name:   'Harmonizer',
      cat:    'fx',
      width:  3,
      height: 2,
      resize: {minX: 2, maxX: 12, minY: 2, maxY: 8},

      inputs: {
        audio: {type: 'audio', bypass: 'audio'},

        formant: {
          type: 'signal', min: -12, max: 12, default: 0,
          format: 'semitones',
        },
        follow: {
          type: 'signal', min: 0, max: 1, default: 0, format: 'percent',
        },
        level: {
          type: 'signal', min: 0, max: 1, default: 1, format: 'percent',
        },

        // Hz on the wire, notes on the face: a range is set by ear against the
        // part being harmonized.  60Hz floor: PSOLA's grain ring cannot hold a
        // longer period.
        min: {
          type: 'scalar', scale: 'log', min: 60, max: 2000, default: 80,
          format: 'pitch',
        },
        max: {
          type: 'scalar', scale: 'log', min: 100, max: 4000, default: 1000,
          format: 'pitch',
        },
        track: {
          type: 'scalar', min: 0.05, max: 0.95, default: 0.35,
          format: 'percent',
        },
      },

      outputs: {
        audio:  {type: 'audio'},
        detect: {type: 'signal'},    // where the singer was found
        conf:   {type: 'signal'},
      },

      // The bars hold nothing of their own: what they draw is the chord below
      state: {chord: {}},

      data: defaults(),

      // The chord takes the width and every cell of height a resize adds; the
      // knobs keep their size on the bottom edge.  Four across, because they
      // are the four a part is dialled in with -- `min` and `max` are set once
      // by ear and then left, so they live on their ports and in the inspector.
      ui: [
        {ui: 'chordbars', state: 'chord', l: 0, r: 0, t: 0, b: 0.8},

        {input: 'formant', ui: 'knob', l: 0.04, b: 0.03, w: 0.7, h: 0.7,
          label: 'Formant'},
        {input: 'follow', ui: 'knob', l: 0.78, b: 0.03, w: 0.7, h: 0.7,
          label: 'Follow'},
        {input: 'level', ui: 'knob', l: 1.52, b: 0.03, w: 0.7, h: 0.7},
        {input: 'track', ui: 'knob', l: 2.26, b: 0.03, w: 0.7, h: 0.7},
      ],
    }
  }


  // Derived state, rebuilt whenever the chord is edited (AudioComponent)
  onEdit(config) {
    this.chord = chordOf(config.data)
  }


  process(inputs, outputs, ctx) {
    const chord = this.chord
    const mono  = this.mono
    const shift = this.shift
    const form  = this.form
    const wet   = this.wet

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const tracker = this.trackers[vo]
      const audio   = inputs.audio[vo]
      const out     = outputs.audio[vo]
      const level   = inputs.level[vo]
      const fmt     = inputs.formant[vo]
      const fol     = inputs.follow[vo]
      const lo      = inputs.min[vo]

      if (ctx.voices[vo].isNew) {
        tracker.reset()
        this.coasts[vo].reset()
        for (const a of this.an[vo]) a.reset()
        for (const n of this.notes[vo]) for (const g of n) g.reset()
      }

      tracker.setRange(lo, Math.max(inputs.max[vo], lo * 1.1))
      tracker.voiced = inputs.track[vo]
      tracker.stay   = Math.min(0.95, tracker.voiced + 0.25)

      // Detected once for the whole chord, on the mono sum: per-channel
      // detection would let the sides of a stereo vocal drift apart
      for (let s = 0; s < _BLOCK_; s++) {
        let sum = 0
        for (let ch = 0; ch < _CHS_; ch++) sum += audio[ch][s]
        mono[s] = sum / _CHS_
      }

      tracker.push(mono)

      const found  = tracker.freq
      const period = this.coasts[vo].period(tracker.period)

      // The block goes in once, however many notes read it back out
      for (let ch = 0; ch < _CHS_; ch++)
        this.an[vo][ch].push(audio[ch], period)

      for (let ch = 0; ch < _CHS_; ch++) out[ch].fill(0)

      for (let i = 0; i < chord.length; i++) {
        const note  = chord[i]
        const grids = this.notes[vo][i] ??=
          this.an[vo].map(a => new PSOLAVoice(a))

        for (let s = 0; s < _BLOCK_; s++) {
          shift[s] = note.semis
          // What `follow` buys: at 0 the formants stay where the singer put
          // them, which is a choir; at 1 they ride the interval, which is the
          // hardware harmonizer's throaty low voice and thin high one
          form[s] = fmt[s] + fol[s] * note.semis
        }

        for (let ch = 0; ch < _CHS_; ch++) {
          grids[ch].process(wet[ch], shift, form)

          for (let s = 0; s < _BLOCK_; s++)
            out[ch][s] += wet[ch][s] * note.level * level[s]
        }
      }

      outputs.detect[vo].fill(found)
      outputs.conf[vo].fill(tracker.conf)
    }
  }
}
