import {samples}      from '../engine/mediaAudio.js'
import {clipSeconds}  from '../engine/WaveCache.js'
import {HOLD_SECONDS} from '../engine/samplePages.js'
import {bagPatch, relinkFields} from '../engine/relink.js'
import {parse}        from '../engine/MediaRegistry.js'
import WaveDoc        from '../algo/WaveDoc.js'
import {replay}       from '../algo/waveEdit.js'

// A config bag that NAMES a sample: `src`, the list of what has been done to it,
// and the values it is set to.  A Sampler's element holds one; so does a sample
// clip on a Lanes lane, a few levels deeper in the same config (see
// engine/clipKinds.SampleClip).  Both are edited by the same editor, so what it
// takes to feed one is here rather than written out twice.
//
// The buffer is never stored.  It is the file with the edit list replayed onto
// it, derived exactly as MediaResolve derives it for the worker -- so what the
// editor draws is what is being heard, and a project carries a pointer and a
// list of edits rather than the audio (see engine/MediaResolve.decode).
//
// A host supplies `own` (the bag) and `dataPath()` (where it lives), and takes
// what `sampleBuf` returns wherever it wants to draw it.
export default {
  data() {return {busy: false}},


  computed: {
    // Everything the buffer is derived from, as one comparable value.  A watch
    // on this is what rebuilds the buffer when an edit lands or an undo takes
    // one back.
    editKey() {
      return `${this.own?.src ?? ''}#${JSON.stringify(this.own?.edits ?? [])}` +
        `#${JSON.stringify(this.own?.params ?? {})}`
    },
  },


  methods: {
    // The file this bag names, with its own edits replayed onto it -- or null
    // where there is nothing to derive: no file, one too long to hold, or an
    // edit that overtook this read.  `busy` is on for the duration, which is
    // what a host shows while a big file is being decoded.
    //
    // A sample too long to hold is not decoded here for the same reason it is
    // not decoded for the worker: gigabytes an hour, which is not a thing a tab
    // holds (see engine/samplePages.js).  What a host does about that differs --
    // a Sampler draws it from its pages, a clip cannot play one at all -- so
    // this only declines.
    async sampleBuf() {
      const src = this.own?.src
      if (!src) return null

      const key  = this.editKey
      const rate = this.$root.engine?.ctx?.sampleRate ?? 48000
      this.busy  = true

      try {
        if (HOLD_SECONDS < await clipSeconds(src)) return null

        const {channels} = await samples(src, rate)
        if (key != this.editKey) return null      // an edit overtook this one

        // Copied: these are the decode cache's own arrays, handed to every
        // holder of the same file (see engine/mediaAudio.load)
        const doc = new WaveDoc(channels.map(ch => ch.slice()), rate)
        replay(doc, this.own.edits)

        return {chans: doc.chans, rate}

      } finally {this.busy = false}
    },


    // An EMPTY document, so a host with nothing loaded still has an editor: its
    // toolbar is what there is to load one from, and it is where every other
    // thing you would do to a sample lives.  One silent sample rather than none
    // -- a zero-length buffer has no peaks to build a pyramid from (see
    // algo/WaveDoc).
    blank() {
      return {name: this.name, chans: [new Float32Array(1)],
        rate: this.$root.engine?.ctx?.sampleRate ?? 48000}
    },


    // Fields of the bag, as one undoable edit.  Which stack it lands on is the
    // host's scope and not this one's (see ui/docEditor.js).
    commit(next, desc) {
      const {patch, inverse} = bagPatch(this.own, this.dataPath(), next)

      this.hostEdit(patch, inverse, desc)
    },


    // An edit is APPENDED to the list rather than applied to anything: that list
    // is what the project carries and what undo walks back, and both the worker
    // and the editor derive from it (see algo/waveEdit.compile)
    onEdit(desc) {
      this.commit({edits: [...(this.own?.edits ?? []), desc]}, `${desc.op} sample`)
    },


    // A value moved, not an edit made: what arrives is the whole set as it now
    // stands, so this REPLACES rather than appends (see algo/waveParams.js)
    onParams(params) {this.commit({params}, 'sample settings')},


    // Point the bag at a file.  `src` alone would leave the old file's edits
    // playing over the new file's samples, which is what `relinkFields` exists
    // to stop (see engine/relink.js).  `extra` is for a holder with more that
    // belongs to the file it names -- a clip's content length and its play
    // region both do (see SampleClipEditor.onPickMedia).
    openSrc(uri, name, extra, desc = 'load sample') {
      this.commit({...relinkFields(parse(uri)?.kind, uri, name), ...extra}, desc)
    },


    // --- the session (see ui/docEditor.js) -------------------------------------
    // What the sample IS, which is the whole of what an editing session moves:
    // the file it came from, what has been done to it, and what it is set to.
    // Nothing else in the bag is the editor's -- `history` least of all, and on
    // a clip not one of the numbers that place it on the lane.
    // `docExtra` is for a host whose session moves more than the sample: a clip
    // editor sets the play region too, and that is the CLIP's and not the
    // sample's -- a Sampler's bag has no such thing (see SampleClipEditor).
    docFields() {
      const {src = null, name = null, edits = null, params = null} =
        this.own ?? {}

      return JSON.parse(JSON.stringify(
        {src, name, edits, params, ...this.docExtra?.()}))
    },


    docOpen() {return this.docFields()},

    // The one entry that stands for the session, against what it opened on
    docExit(was) {return bagPatch(was, this.dataPath(), this.docFields())},
  },
}
