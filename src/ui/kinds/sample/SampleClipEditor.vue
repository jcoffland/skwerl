<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import SampleEditor from './SampleEditor.vue'
import MediaGallery from '../../../components/MediaGallery.vue'
import editorKeys   from '../../editorKeys.js'
import docEditor    from '../../docEditor.js'
import mediaHolder  from '../../mediaHolder.js'
import sampleBag from './sampleBag.js'
import {sampleFields} from '../../../engine/sampleFile.js'
import {elValue, elPort} from '../../../components/uiElement.js'
import {barsOf}     from '../../../engine/clips.js'
import {barBeats}   from '../../../engine/MusicalTime.js'


// ONE sample clip, filling the panel.
//
// The wave editor and nothing else: a sample clip is a media bag -- a file, the
// edits made to it and the values it is set to -- which is the same bag a
// Sampler's element holds, so it opens in the same editor the library and the
// Sampler open (see ui/kinds/sample/sampleBag.js, ui/kinds/sample/SampleEditor.vue).  It was a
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
// its content means everywhere else here (see engine/sampleDoc.FX, audio/Lanes.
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
  components: {SampleEditor, MediaGallery},
  mixins:     [mediaHolder, sampleBag, editorKeys, docEditor],
  mediaKind:  'sample',

  // The editor inside this one writes and steps through here, Ctrl-Z included
  provide() {return {editHost: this}},

  // What every editor is handed (see docs/Clip_Kinds.md): the component and
  // the element naming the clip.  `head` is never drawn: the editor plays its
  // own transport (see SampleUI.headOf).
  props: {
    compID: {type: String},
    comp:   {type: Object},
    el:     {type: Object, default: {}},
    head:   {type: Number, default: -1},
  },

  emits: ['close'],


  data() {return {editing: null}},          // the buffer the editor is open on


  // The file, its edits and its values -- anything the buffer is derived from
  watch: {editKey: {immediate: true, handler() {this.rebuild()}}},


  computed: {
    ui()   {return this.el},
    port() {return elPort(this.el)},

    // The bag this editor is on, which is the clip itself (see ui/kinds/sample/sampleBag.js)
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
    // None: a clip has no window of its own.  Its loop is its document's, and
    // the document is what the editor is already showing, so the editor reads
    // it there and this stays null (see SampleEditor.tellLoop,
    // engine/sampleDoc.playOf).
    loopRange() {return null},


    // A clip is saved as a SAMPLE reference, and called what it is called
    mediaFormat() {return 'sample'},

    // The browser's second accept, where there is something to keep: a clip
    // that is already a document has regions and effects that a REPLACE holds
    // on to and an OPEN drops (see ui/kinds/sample/sampleBag.replaceSrc)
    replaceAlt() {
      return this.clip?.regions?.length ? 'Replace audio' : ''
    },
    mediaName()   {return this.name},

    // Why there is no editor.  One reason, since nothing loaded gets an empty
    // document rather than this (see rebuild).
    empty() {return this.busy ? 'Loading…' : 'This sample is too long to edit here'},

    // --- the visit (see ui/docEditor.js) -------------------------------------
    // A hundred trims and fades in the editor are a hundred steps here and ONE
    // from the lanes, which is the rule every sub-editor follows.  Its scope is
    // the clip, which is where every one of them lands (see sampleBag.commit).
    docPath() {return this.dataPath()},
    docDesc() {return 'edit sample'},
  },


  methods: {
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
      // changed is which file they read (see ui/kinds/sample/sampleBag.replaceSrc)
      if (how == 'alt') return this.replaceSrc(f.uri, f.name)

      // No content length and no region: how long one time round is comes from
      // the document, which `settleBags` writes once the audio has turned up
      // and said how much of it there is (see SampleKind.contentBars)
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
  //- hands back what was done and waits to be given the result (see SampleEditor).
  //- The loop range is the clip's own play region, so the selection in there and
  //- the repeat lines out on the lane are one thing in both directions
  SampleEditor(v-if="editing", :audio="editing", :values="clip?.params",
    :loopRange="loopRange", :bag="clip", report, back, @back="$emit('close')",
    @doc="onDoc", @live="onDocLive",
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
    color var(--empty)
</style>
