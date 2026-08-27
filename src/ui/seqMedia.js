import mediaHolder from './mediaHolder.js'
import registry, {parse, stemName} from '../engine/MediaRegistry.js'
import {elValue}  from '../components/uiElement.js'
import {BLANK_SEQ} from '../engine/seqData.js'

const MAXSTEPS = 1024
const clamp    = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

// A value array read from a file: anything unreadable falls back to the default
const cleanVals = (a, def) => (Array.isArray(a) ? a : [])
  .map(v => Number.isFinite(+v) ? clamp(+v, 0, 1) : def)


// The library end of a Beat Seq lane: what browsing, saving and a drop mean for
// one.  Shared by the face and the editor, which hold the same lane through the
// same element -- the face's own, and the editor's with the selected lane's
// index on it (see components/BeatSeqEditor.vue).
//
// A file is a list of sequences (see engine/mediaSave.js).  One file is one
// lane -- the first sequence in it -- and several files dropped together fill
// forward onto the lanes after this one, growing the component if they have to
// (see mediaHolder.loadMediaList).  A whole kit goes on the GRID rather than on
// a lane: dropped there it builds the component, lanes and all (see
// engine/mediaDrop.js).
export default {
  mixins:    [mediaHolder],
  mediaKind: 'seq',
  mediaType: 'BeatSeq',


  methods: {
    // The lane this element holds, defaulted: a bank holds what has been
    // written to it, so a lane never touched has no bag of its own
    elSeq() {return elValue(this.comp, this.ui) ?? BLANK_SEQ()},


    // What a library sequence replaces on the lane: the pattern, and nothing
    // else -- the step size rides in beside it (see mediaAlso)
    async mediaData(uri) {
      let file

      try {file = await registry.json(uri)}
      catch (e) {
        this.$root.message(`Could not read sequence: ${e.message}`)
        return null
      }

      // Kept for mediaAlso, which is handed the uri rather than the file
      ;(this._files ??= new Map()).set(uri, file)

      const seq = file.patterns?.[0]
      if (!seq) {
        this.$root.message('No patterns in that file')
        return null
      }

      return {
        steps: clamp(Math.round(+seq.steps || 1), 1, MAXSTEPS),
        vels:  cleanVals(seq.vels, 0),
        lens:  cleanVals(seq.lens, 1),
      }
    },


    // What a load sets outside the lane's own bag.  The step size is the whole
    // component's, and a pattern on the wrong grid is not the beat that was
    // saved.  The name is the file's: a stack of lanes is unreadable without
    // names, and the contents hold none.
    mediaAlso(ui, uri, patch, inverse) {
      if (!uri) return

      const div = this._files?.get(uri)?.div

      if (div && div !== this.data?.div) {
        patch.push(['set', ['data', 'div'], div])
        inverse.push(['set', ['data', 'div'], this.data?.div])
      }

      const i    = ui.index ?? 0
      const name = stemName(parse(uri).path)
      const prev = this.data?.labels?.[i]
      if (!name || name === prev) return

      patch.push(['set', ['data', 'labels', i], name])
      inverse.push(['set', ['data', 'labels', i], prev])
    },


    // What a lane saves as: a beat with one lane in it, so one file holds one
    // pattern or a whole kit (see engine/mediaSave.js)
    mediaComp() {
      return {type: 'BeatSeq', data: {div: this.data?.div, lanes: 1, bank: 0,
        banks: [{seqs: [this.elSeq()]}]}}
    },
  },
}
