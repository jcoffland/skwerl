import {samples}      from '../../../engine/mediaAudio.js'
import {clipSeconds}  from '../../../engine/SampleCache.js'
import {HOLD_SECONDS} from '../../../engine/samplePages.js'
import {bagPatch, relinkFields} from '../../../engine/relink.js'
import {parse, isSampleDoc, stemName, baseName}
  from '../../../engine/MediaRegistry.js'
import {carry}        from '../../../engine/carry.js'
import {readSamps} from '../../../engine/sampleFile.js'
import {isSamp}   from '../../../engine/sampleDoc.js'
import SampleBuffer        from '../../../algo/SampleBuffer.js'
import SampleWindow, {chansOf} from '../../../algo/SampleWindow.js'
import {replay}       from '../../../algo/sampleEdit.js'

// A config bag that NAMES a sample: `src`, the list of what has been done to it,
// and the values it is set to.  A Sampler's element holds one; so does a sample
// clip on a Lanes lane, a few levels deeper in the same config (see
// SampleKind).  Both are edited by the same editor, so what it
// takes to feed one is here rather than written out twice.
//
// The buffer is never stored.  It is the file with the edit list replayed onto
// it, derived exactly as MediaResolve derives it for the worker -- so what the
// editor draws is what is being heard, and a project carries a pointer and a
// list of edits rather than the audio (see engine/MediaResolve.decode).
//
// A host supplies `own` (the bag) and `dataPath()` (where it lives), and takes
// what `sampleBuf` returns wherever it wants to draw it.
// What OPENING `uri` means on anything that holds a sample, as the fields to
// commit.  A SAMPLE DOCUMENT is not audio: it names the audio and says which
// stretches of it to play, so opening one takes the whole of that -- the file it
// names, its regions, its loop -- and it is what Save wrote (see
// engine/sampleDoc.js, engine/mediaSave.SAVABLE.SampleDoc).  Anything else IS the
// audio.
//
// One answer for every way a sample arrives.  A document dropped on a lane went
// in as `src: <the .skwerl-samp>` -- audio that is not audio -- and the fetch
// reported the document itself as a missing file (Joseph, 2026-09-23).
//
// A file may hold several (see engine/sampleFile.js): `sampleItems` is every
// one, each the fields it opens as -- a document's, or a file's it names --
// and what holds one takes the first.
export async function sampleItems(uri, name) {
  const path = parse(uri)?.path
  uri = await carry(uri)

  if (!isSampleDoc(path)) return [relinkFields(parse(uri)?.kind, uri,
    name || baseName(path ?? ''))]

  const items = await readSamps(uri)
  const stem  = stemName(name || path || '')

  return Promise.all(items.map(async (it, i) => {
    const named = it.name || (items.length < 2 ? stem : `${stem} ${i + 1}`)

    return isSamp(it) ? {src: await carry(it.src), name: named,
      regions: it.regions, play: it.play, slip: it.slip, seq: it.seq,
      edits: null, params: null}
      : relinkFields(parse(it.src)?.kind, it.src, named)
  }))
}


export const sampleFields = async (uri, name) =>
  (await sampleItems(uri, name))[0]


export default {
  data() {return {busy: false}},


  computed: {
    // Everything the buffer is derived from, as one comparable value.  A watch
    // on this is what rebuilds the buffer when an edit lands or an undo takes
    // one back.
    //
    // NOT the regions: those are read where the sample is played and drawn, so
    // moving one changes no buffer at all (see engine/SampleSource.js).  The
    // editor watches the document itself.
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
    // this only declines.  `most` is how long a host will take: an editor with
    // nothing else to hold takes longer, decoded for itself and not kept (see
    // mediaAudio.samples).
    //
    // What comes back is ONE copy, on shared memory: `win`, which the regions
    // are read from, and `chans`, views of the same samples for the editor to
    // draw and measure.  It was four -- the cache, a copy for the edits, the
    // editor's own and the window it built -- 2.6GB for half an hour.
    async sampleBuf(most = HOLD_SECONDS) {
      const src = this.own?.src
      if (!src) return null

      const key  = this.editKey
      const rate = this.$root.engine?.ctx?.sampleRate ?? 48000
      this.busy  = true

      try {
        const sec = await clipSeconds(src)
        if (most < sec) return null

        const {channels} = await samples(src, rate, sec <= HOLD_SECONDS)
        if (key != this.editKey) return null      // an edit overtook this one

        // Copied first where there are edits to replay: these may be the decode
        // cache's own arrays, handed to every holder of the same file (see
        // engine/mediaAudio.load), and an edit can write in place
        const edits = this.own.edits
        const doc   = new SampleBuffer(edits?.length
          ? channels.map(ch => ch.slice()) : channels, rate)
        replay(doc, edits)

        const win = SampleWindow.of(doc.chans, true)
        if (!win) return {chans: doc.chans, rate}      // nothing in the file

        return {chans: chansOf(win).slice(0, doc.chans.length), rate, win}

      } finally {this.busy = false}
    },


    // An EMPTY document, so a host with nothing loaded still has an editor: its
    // toolbar is what there is to load one from, and it is where every other
    // thing you would do to a sample lives.  One silent sample rather than none
    // -- a zero-length buffer has no peaks to build a pyramid from (see
    // algo/SampleBuffer).
    blank() {
      return {name: this.name, chans: [new Float32Array(1)],
        rate: this.$root.engine?.ctx?.sampleRate ?? 48000}
    },


    // Fields of the bag, as one undoable edit.  Whose scope it lands in is the
    // host's business and not this one's (see ui/docEditor.js).
    commit(next, desc) {
      const {patch, inverse} = bagPatch(this.own, this.dataPath(), next)

      this.hostEdit(patch, inverse, desc)
    },


    // An edit is APPENDED to the list rather than applied to anything: that list
    // is what the project carries and what undo walks back, and both the worker
    // and the editor derive from it (see algo/sampleEdit.compile)
    onEdit(desc) {
      const at   = [...this.dataPath(), 'edits']
      const list = this.own?.edits
      const end  = [...at, list?.length]
      const name = `${desc.op} sample`

      if (list) this.hostEdit([['ins', end, desc]], [['del', end]], name)
      else this.hostEdit([['set', at, [desc]]], [['set', at, null]], name)
    },


    // A value moved, not an edit made: what arrives is the whole set as it now
    // stands, so this REPLACES rather than appends (see algo/sampleParams.js)
    onParams(params) {this.commit({params}, 'sample settings')},


    // ...and the same for the DOCUMENT, which is where those values live once a
    // sample has any: a few fields of the bag, committed together, so one
    // commit takes the lot and one undo brings it back (see engine/sampleDoc.js).
    //
    // The whole document and not its regions alone: the play region and the
    // slip are equally the document's, and leaving them out was an edit that
    // silently did half of what it said.
    //
    // `params` and `edits` go with them.  A bag that has regions IS a document,
    // and those two are the older shape it was made from -- left behind they
    // would be a second account of the same thing, and the stale one.
    onDoc(doc, desc = 'sample regions') {
      const next = {regions: doc.regions, play: doc.play, slip: doc.slip ?? 0}
      for (const k of ['params', 'edits'])
        if (this.own?.[k] != null) next[k] = null

      this.commit(next, desc)
    },


    // ...and the same document as a PREVIEW, which is what a drag in the editor
    // sounds like before it is let go.  No undo entry and nothing stored: it
    // goes to the worker so the project's transport follows the gesture, and
    // the real commit replaces it on the drop (see ui/editHost.hostPreview,
    // ui/kinds/sample/SampleEditor.audition).
    //
    // The fields whole, not what changed: the worker holds the last preview,
    // not the bag, so a value dragged back to where it started must still go.
    onDocLive(doc) {
      const at = this.dataPath()
      this.hostPreview([['set', [...at, 'regions'], doc.regions],
        ['set', [...at, 'play'], doc.play],
        ['set', [...at, 'slip'], doc.slip ?? 0]])
    },


    // Point the bag at a file.  `src` alone would leave the old file's edits
    // playing over the new file's samples, which is what `relinkFields` exists
    // to stop (see engine/relink.js).  `extra` is for a holder with more that
    // belongs to the file it names -- a clip's content length and its play
    // region both do (see SampleClipEditor.onPickMedia).
    async openSrc(uri, name, extra, desc = 'load sample') {
      this.commit({...await sampleFields(uri, name), ...extra}, desc)
    },


    // ...and the other way of pointing at a file: REPLACE the audio and keep
    // every region and every effect exactly as they are.
    //
    // Open means "play this file" and drops what was done to the last one;
    // this means "the same edit, another take".  A document reads its file by
    // TIME, so the regions go on meaning what they meant -- which is what the
    // format is for (see docs/Sample_Clips.md, engine/sampleDoc.js).
    async replaceSrc(uri, name) {
      this.commit({src: await carry(uri),
        name: stemName(name || parse(uri)?.path || '')}, 'replace audio')
    },
  },
}
