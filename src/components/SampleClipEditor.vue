<script>
import WaveEditor   from './WaveEditor.vue'
import MediaGallery from './MediaGallery.vue'
import editorKeys   from '../ui/editorKeys.js'
import docEditor, {docKeyOf} from '../ui/docEditor.js'
import mediaHolder  from '../ui/mediaHolder.js'
import sampleBag, {sampleFields} from '../ui/sampleBag.js'
import {elValue}    from './uiElement.js'
import {barsOf}     from '../engine/clips.js'
import {barBeats}   from '../engine/MusicalTime.js'


// ONE sample clip, filling the panel.
//
// The wave editor and nothing else: a sample clip is a media bag -- a file, the
// edits made to it and the values it is set to -- which is the same bag a
// Sampler's element holds, so it opens in the same editor the library and the
// Sampler open (see ui/sampleBag.js, components/WaveEditor.vue).  It was a
// canvas of its own drawing a peak envelope, which looked like nothing else in
// the app and could not edit anything (Joseph, 2026-09-20).
//
// ONE bar, the editor's own: Open, Save, the transport, the tools and the way
// back, exactly as a Sampler gets them, so there is no second loader here to
// keep in step with that one.
//
// There used to be a bar above it with the clip's own Rate, Gain and Loop on
// it.  All three are gone (Joseph, 2026-09-22): how fast a sample plays and how
// loud it is are the DOCUMENT's, one region at a time, and a clip stretched
// past what it plays now always repeats -- which is what a clip stretched past
// its content means everywhere else here (see engine/sampDoc.FX, audio/Lanes.
// playAudio).
//
// Trimming, fading and the rest are edits on the bag; where the clip sits on the
// lane and how much of it plays are its edges and its region markers, which
// belong to the stack (see docs/Lanes.md).
//
// What it is NOT is a Sampler.  No grains, no per-voice anything, and a file too
// long to hold is refused rather than paged -- a lane plays a clip from one
// buffer, so there would be nothing to hear (see audio/Lanes.playAudio).
export default {
  name:       'SampleClipEditor',
  components: {WaveEditor, MediaGallery},
  mixins:     [mediaHolder, sampleBag, editorKeys, docEditor],
  mediaKind:  'sample',

  // The editor inside this one writes and steps through here, Ctrl-Z included
  provide() {return {editHost: this}},

  props: {
    compID: {type: String},
    comp:   {type: Object},
    lane:   {type: Number, default: 0},     // the lane's SLOT
    at:     {type: Number, default: 0},     // which clip on it

    // Where the clip lives, which the panel hands to every clip editor.  This
    // one addresses its own through `ui`, as every element view does; declared
    // so it does not fall through onto the root element as an attribute.
    clipAt: {type: Array, default: null},
  },

  emits: ['close'],


  data() {return {editing: null}},          // the buffer the editor is open on


  // The file, its edits and its values -- anything the buffer is derived from
  watch: {editKey: {immediate: true, handler() {this.rebuild()}}},


  computed: {
    // Addressed exactly as the stack addresses one (see LanesEditor.clipUI)
    ui()   {return {data: ['lanes', this.lane, 'clips'], index: this.at}},
    port() {return undefined},

    // The bag this editor is on, which is the clip itself (see ui/sampleBag.js)
    clip() {return elValue(this.comp, this.ui)},
    own()  {return this.clip},

    name()  {return this.clip?.name || this.srcName || 'sample'},
    srcName() {return (this.clip?.src ?? '').split('/').pop() || ''},

    // How long the clip's CONTENT is, in bars -- how often the lane repeats it.
    // Not `len`, which is how much lane it covers: the difference between the
    // two is the repeat.  The kind answers, so a sample's comes from its own
    // document and is not stored twice (see clips.barsOf).
    bars()  {return barsOf(this.clip)},

    barBeats() {return barBeats(this.$root.timeSig)},

    // The clip's loop, in the units this editor marks one out in -- frames.
    //
    // NOT `clips.regionOf`, which every other editor uses: that reads the
    // clip's own `off`/`span`, and a sample clip has neither.  Its loop is its
    // document's, and the document is what the editor is already showing, so
    // the editor reads it there and this stays null (see WaveEditor.tellLoop,
    // engine/sampDoc.playOf).
    loopRange() {return null},


    // A clip is saved as a SAMPLE reference, and called what it is called
    mediaFormat() {return 'sample'},

    // The browser's second accept, where there is something to keep: a clip
    // that is already a document has regions and effects that a REPLACE holds
    // on to and an OPEN drops (see ui/sampleBag.replaceSrc)
    replaceAlt() {
      return this.clip?.regions?.length ? 'Replace audio' : ''
    },
    mediaName()   {return this.name},

    // Why there is no editor.  One reason, since nothing loaded gets an empty
    // document rather than this (see rebuild).
    empty() {return this.busy ? 'Loading…' : 'This sample is too long to edit here'},

    // --- the session (see ui/docEditor.js) ------------------------------------
    // A hundred trims and fades in the editor are a hundred entries here and
    // ONE on the project, which is the rule every sub-editor follows.
    //
    // The session's stack lives on the COMPONENT's data, where the curve
    // editor's does -- not on the clip.  A clip is written back whole by
    // anything that moves one, and the stack went with it: the entries this
    // editor pushed were gone by the time Ctrl-Z asked for them, which is
    // undo doing nothing at all (Joseph, 2026-09-21).  It would also have been
    // saved inside the clip, and copied with it.
    docBag()   {return this.comp.data},

    // ...so the stamp has to name the CLIP, since the bag no longer does: a
    // stack belongs to one clip's session and must not survive opening another
    docStamp() {return docKeyOf(`${this.dataPath().join('.')}#${this.editKey}`)},
    docDesc()  {return 'edit sample'},
  },


  methods: {
    // What this session moves beyond the sample itself: the clip's play region,
    // which is set in here and has to come back out on the one entry the
    // session leaves behind (see ui/sampleBag.docFields)
    docExtra() {
      const {off = null, span = null} = this.clip ?? {}
      return {off, span}
    },


    // The buffer the editor is open on: the file with this clip's own edits
    // replayed onto it.  Nothing loaded is an EMPTY document and not nothing --
    // the editor's own toolbar is the only way to load one.  Null is the one
    // case there is no editor for: a file too long to hold (see sampleBuf).
    async rebuild() {
      if (!this.clip?.src) return this.editing = this.blank()

      try {
        const got = await this.sampleBuf()
        this.editing = got ? {name: this.name, ...got} : null

      } catch (e) {
        this.$root.message(`Cannot show sample: ${e.message}`)
        this.editing = null
      }
    },


    // The file this clip names.  Its edits go with it -- they describe the file
    // being replaced (see engine/relink.js) -- and so do the two things measured
    // against the content: how long the content IS, and the window into it that
    // plays.  Where the clip sits on the lane and how much of it it covers are
    // left alone; those are its edges, not the file's business.
    //
    // `how` is WHICH button the browser was accepted with: it offers a second
    // one where this clip is a document, since opening a file and putting
    // another one under the edits you already have are different acts (see
    // components/MediaGallery.alt).
    async onPickMedia(files, how) {
      const f = files?.[0]
      this.browsing = null
      if (!f) return

      // Replacing the audio keeps the regions AND the clip's placement: what
      // changed is which file they read (see ui/sampleBag.replaceSrc)
      if (how == 'alt') return this.replaceSrc(f.uri, f.name)

      // No content length and no region: how long one time round is comes from
      // the document, which `settleBags` writes once the audio has turned up
      // and said how much of it there is (see clipKinds.SampleClip.contentBars)
      //
      // ...and a document that already says so makes the clip ONE time round
      // of it, as it does opened from the lanes (see LanesEditor.mediaData)
      const fields = await sampleFields(f.uri, f.name)

      this.commit({...fields, bars: null, off: 0, span: 0,
        ...(0 < fields.play?.bars ? {len: fields.play.bars} : {})}, 'load sample')
    },
  },
}
</script>


<template lang="pug">
.sample-clip-editor
  //- The library's own sample editor, on this clip's bag.  `report` is what
  //- makes the edits land on the clip rather than on a document of its own: it
  //- hands back what was done and waits to be given the result (see WaveEditor).
  //- The loop range is the clip's own play region, so the selection in there and
  //- the repeat lines out on the lane are one thing in both directions
  WaveEditor(v-if="editing", :audio="editing", :values="clip?.params",
    :loopRange="loopRange", :bag="clip", report, back, @back="$emit('close')",
    @edit="onEdit", @params="onParams", @doc="onDoc", @live="onDocLive",
    @browse="browsing = $event || 'open'", @msg="$root.message($event)")

  .sce-empty(v-else) {{empty}}

  MediaGallery(v-if="browsing", :mode="browsing", :place="mediaPlace",
    :name="mediaName", :format="mediaFormat", :alt="replaceAlt",
    @pick="onPickMedia", @close="browsing = null")
</template>


<style lang="stylus">
.sample-clip-editor
  flex 1
  display flex
  flex-direction column
  min-height 0
  min-width 0

  .sce-empty
    flex 1
    display flex
    align-items center
    justify-content center
    color #555
</style>
