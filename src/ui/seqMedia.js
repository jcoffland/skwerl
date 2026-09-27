import mediaHolder from './mediaHolder.js'
import registry    from '../engine/MediaRegistry.js'
import {elData, elValue} from '../components/uiElement.js'
import {BLANK_SEQ, seqsOf} from '../engine/seqData.js'

// Detached from Vue's proxies before it goes into a patch
const raw = o => o === undefined ? undefined : JSON.parse(JSON.stringify(o))


// The library end of a sequence: what browsing, saving and a drop mean for
// one.  Shared by the face and the editor, which hold the same sequence through
// the same element -- a Beat Seq's pattern on show, `['patterns', '@pattern']`,
// or a seq clip's `seq`, where the editor was opened on a clip (`bag`).
//
// A file is a list of sequences (see engine/mediaSave.js).  A Beat Seq takes
// the whole list as its patterns, as a Piano Roll takes a MIDI file's tracks as
// its banks; a clip holds one sequence, and takes the first.  An audition is
// that first sequence either way, played in the sequence being edited -- which
// always exists, so there is nothing to lay down first.
export default {
  mixins:    [mediaHolder],
  mediaKind: 'seq',
  mediaType: 'BeatSeq',


  computed: {
    // Whether this edits a list of patterns, or the one sequence a clip holds
    banked() {return !this.bag},
  },


  methods: {
    // What a library file replaces in the sequence this element holds: the
    // file's first, step size and all.  The whole list is kept for mediaOps,
    // which is handed the uri rather than the file.
    async mediaData(uri) {
      let seqs

      try {seqs = seqsOf(await registry.json(uri))}
      catch (e) {
        this.$root.message(`Could not read sequence: ${e.message}`)
        return null
      }

      if (!seqs.length) {
        this.$root.message('No patterns in that file')
        return null
      }

      ;(this._files ??= new Map()).set(uri, seqs)
      return seqs[0]
    },


    // A Beat Seq takes every sequence in the file as its patterns, the first
    // on show.  Whole, with the patterns it had as the inverse: an audition
    // went to the worker alone, so this component's copy is still the start.
    mediaOps(ui, next, patch, inverse, uri) {
      const seqs = this._files?.get(uri)
      if (!this.banked || !seqs)
        return mediaHolder.methods.mediaOps.call(this, ui, next, patch, inverse)

      const d = elData(this.comp, ui)

      patch.push(['set', ['data', 'patterns'], seqs],
        ['set', ['data', 'pattern'], 0])
      inverse.push(['set', ['data', 'patterns'], raw(d?.patterns)],
        ['set', ['data', 'pattern'], d?.pattern ?? 0])
    },


    // What saves: every pattern of a Beat Seq, or the clip's one sequence as a
    // list of one (see engine/mediaSave.js)
    mediaComp() {
      const data = this.banked ? elData(this.comp, this.ui)
        : {patterns: [elValue(this.comp, this.ui) ?? BLANK_SEQ()]}

      return {type: 'BeatSeq', data: {patterns: raw(data?.patterns ?? [])}}
    },
  },
}
