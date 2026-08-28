import {NOTE_NAMES, freqToNote, noteToFreq} from '../engine/note.js'
import {SCALE_CHOICES, SCALE_LABELS, noteFlags, degreeList, snapOffset}
  from '../algo/quantize.js'

// Inspector choices: pitch classes by number
const ROOTS = Object.fromEntries(NOTE_NAMES.map((n, i) => [i, n]))


// Snaps a note frequency to a scale.  The scale and its root are ports like
// anything else, so a key change or a modal shift can be sequenced or
// modulated; the twelve keys on the face are the `Custom` set, held as degrees
// against the root so they move with it.
//
// The snap takes the shorter way round the octave rather than staying inside
// the one the note came from (see snapOffset).  `amount` blends raw to snapped
// in semitones, so a partial setting is pitch correction rather than a hard
// step, and `glide` slews what comes out -- a stepped source made to portamento
// between degrees.
export default class NoteQuantize {
  constructor(ctx) {
    this.notes = null
    this.state = Array.from({length: ctx.voices.length},
      () => ({freq: NaN, root: NaN, note: 0, off: 0, cur: 0, on: false,
        last: NaN, out: 0}))
    this.reset()
  }


  static get config() {
    return {
      name:   'Note Quantize',
      cat:    'note',
      width:  3,
      height: 1,

      inputs: {
        freq:  {type: 'signal', bypass: 'freq'},
        scale: {type: 'enum', choices: SCALE_CHOICES, default: 'Major'},
        root: {
          type: 'scalar', min: 0, max: 11, step: 1, default: 0,
          help: 'The key the scale is measured from',
        },
        amount: {
          type: 'signal', min: 0, max: 1, default: 1,
          help: 'How far a note moves towards the scale',
          format: 'percent',
        },
        glide: {
          type: 'scalar', min: 0, max: 2, default: 0, scale: 'log',
          format: 'duration', help: 'Time to slide between notes',
        },
      },

      outputs: {freq: {type: 'signal'}},

      // The `Custom` set: a flag per scale degree, 0 = the root.  Written by
      // the keys on the face through the `edit` command, and read only while
      // the scale port says Custom -- so a named scale leaves them alone.
      data: {notes: null},

      // The keys answer to a name of their own, as every element does: that is
      // what a compound's face resolves them by, and what the help for them is
      // keyed on.  No bag under it -- the flags are the component's, above.
      state: {degrees: {}},

      // Scale and root share the line below the keys, the knobs take the rest
      ui: [
        // The keys light the degrees `scale` and `root` decide, which is not
        // what they drive: they read them off the component, so a compound's
        // face lights the same keys (see elemLeaf)
        {state: 'degrees', ui: 'notemask', l: 0, t: 0, r: 0, b: 0.5},
        {input: 'scale',  ui: 'select', l: 0.02, b: 0.05, w: 1.25, h: 0.3,
          labels: SCALE_LABELS},
        {input: 'root',   ui: 'select', l: 1.3, b: 0.05, w: 0.5, h: 0.3,
          choices: NOTE_NAMES.map((_, i) => i), labels: ROOTS},
        {input: 'amount', ui: 'knob', label: ' ',
          r: 0.55, b: 0, w: 0.5, h: 0.5},
        {input: 'glide',  ui: 'knob', label: ' ',
          r: 0, b: 0, w: 0.5, h: 0.5},
      ],
    }
  }


  reset() {
    this.scale = null              // forces the degree list on the next block
    this.degs  = []

    for (const st of this.state) {
      st.freq = NaN
      st.last = NaN
      st.on   = false
    }
  }


  onEdit(config) {
    this.notes = config.data?.notes
    this.scale = null
  }


  process(inputs, outputs, ctx) {
    // The scale is a port, so it moves with a wire and not just with an edit
    if (inputs.scale != this.scale) {
      this.scale = inputs.scale
      this.degs  = degreeList(noteFlags(this.scale, this.notes))
    }

    const degs = this.degs

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const freq   = inputs.freq[vo]
      const amount = inputs.amount[vo]
      const out    = outputs.freq[vo]
      const root   = inputs.root[vo]
      const st     = this.state[vo]

      // exp(-1/0) is 0, so no glide lands on the target with no branch
      const coef = Math.exp(-1 / (inputs.glide[vo] * ctx.rate))

      // A fresh note starts where it is, rather than gliding in from the last
      if (ctx.voices[vo].isNew) st.on = false

      for (let s = 0; s < _BLOCK_; s++) {
        const f = freq[s]

        // No note to quantize: pass it on and let the next one start clean
        if (f <= 0) {
          out[s] = f
          st.on  = false
          continue
        }

        // The snap holds for as long as the note does
        if (f != st.freq || root != st.root) {
          st.freq = f
          st.root = root
          st.note = freqToNote(f)
          st.off  = snapOffset(st.note, root, degs)
        }

        const target = st.note + amount[s] * st.off

        if (st.on) st.cur = target + (st.cur - target) * coef
        else {
          st.cur = target
          st.on  = true
        }

        // pow is dear and this holds still through a sustained note
        if (st.cur != st.last) {
          st.last = st.cur
          st.out  = noteToFreq(st.cur)
        }

        out[s] = st.out
      }
    }
  }
}
