<script>
import WaveEditor   from './WaveEditor.vue'
import MediaGallery from './MediaGallery.vue'
import Input        from './Input.vue'
import editorKeys   from '../ui/editorKeys.js'
import docEditor, {docKeyOf} from '../ui/docEditor.js'
import mediaHolder  from '../ui/mediaHolder.js'
import sampleBag    from '../ui/sampleBag.js'
import {paintOf}    from '../ui/clipPaint.js'
import {elValue}    from './uiElement.js'
import {regionOf, regionTo} from '../engine/clips.js'
import {kindOf}    from '../engine/clipKinds.js'
import {sentSamples, bagKey} from '../engine/MediaResolve.js'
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
// Two bars, and they are about different things.  This one is the CLIP's -- the
// way back, the name, and how fast to play it, how loud, and whether it runs on
// past its end.  The editor's own, below it, is the SAMPLE's: Open, Save, the
// transport and the tools, exactly as a Sampler gets them, so there is no second
// loader here to keep in step with that one.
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
  components: {WaveEditor, MediaGallery, Input},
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

    rate()  {return this.clip?.rate ?? 1},
    gain()  {return this.clip?.gain ?? 1},
    loop()  {return !!this.clip?.loop},

    // How long the clip's CONTENT is, in bars -- what its region is measured
    // against.  Not `len`, which is how much lane it covers: the difference
    // between the two is the repeat.
    bars()  {return 0 < this.clip?.bars ? this.clip.bars : this.clip?.len || 1},

    barBeats() {return barBeats(this.$root.timeSig)},

    // The clip's PLAY REGION in the units this editor marks one out in, which
    // for a wave editor is frames.  No arithmetic here: the kind says how long
    // its content is in its own units and `clips.regionOf` does the rest, so
    // this reads the same as the curve editor's markers do (see
    // clipKinds.SampleClip.units).
    loopRange() {
      return this.clip ? regionOf(this.clip, this.units) : null
    },


    // How many frames the audio turned out to be -- what a clip names a file
    // rather than holding, so the side with the buffer is the side that knows.
    //
    // The arrays that went to the DSP, which are the file with this clip's
    // edits AND values on it (see MediaResolve.sentSamples, waveParams.derive).
    // The editor's own buffer is the fallback and carries the edits alone, so
    // the two differ by exactly a stretch -- close enough to place a marker
    // with before the fetch lands, and replaced by the real count when it does.
    units() {
      const sent = sentSamples(bagKey(this.compID, this.clip))
      const n    = sent?.[0]?.length || this.editing?.chans?.[0]?.length || 0

      return kindOf(this.clip ?? {}).units(this.clip, {frames: n})
    },

    // A clip is saved as a SAMPLE reference, and called what it is called
    mediaFormat() {return 'sample'},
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


    // One of the clip's own three, undoably
    set(key, value, desc) {
      if (this.clip && this.clip[key] !== value) this.commit({[key]: value}, desc)
    },


    // The selection in the editor, back onto the clip as its PLAY REGION: a
    // window into the file that the clip loops, which is what the curve editor's
    // two markers move and what the lane draws its repeat lines from.
    //
    // The region only.  Not `at`, not `len`, not `bars` -- where the clip sits
    // and how much lane it covers are its edges on the lane, and a second way to
    // set them from in here would be two controls over one number (see
    // components/ClipEditor.onMarker, which says the same for a curve).
    onLoopRange(range) {
      if (!this.clip) return

      this.commit(regionTo(this.clip, range, this.units), 'sample loop range')
    },


    // The file this clip names.  Its edits go with it -- they describe the file
    // being replaced (see engine/relink.js) -- and so do the two things measured
    // against the content: how long the content IS, and the window into it that
    // plays.  Where the clip sits on the lane and how much of it it covers are
    // left alone; those are its edges, not the file's business.
    async onPickMedia(files) {
      const f = files?.[0]
      this.browsing = null
      if (!f) return

      const bars = await paintOf('sample').barsOf(f.uri, null,
        {beats: this.barBeats, bpm: this.$root.bpm})

      this.openSrc(f.uri, f.name, {bars, off: 0, span: 0})
    },
  },
}
</script>


<template lang="pug">
.sample-clip-editor
  .panel-bar
    button.back(@click="$emit('close')", title="Back to the lanes")
      .fa.fa-chevron-left
    .sce-name {{name}}
    .sce-sep

    //- The CLIP's three, not the sample's: the sample's own are the editor's
    label Rate
    Input.sce-num(:modelValue="rate", format="float", :min="0.01", :max="16",
      @change="set('rate', +$event, 'sample rate')")

    label Gain
    Input.sce-num(:modelValue="gain", format="float", :min="0", :max="4",
      @change="set('gain', +$event, 'sample gain')")

    label Loop
    input.sce-check(type="checkbox", :checked="loop",
      @change="set('loop', $event.target.checked, 'sample loop')")

  //- The library's own sample editor, on this clip's bag.  `report` is what
  //- makes the edits land on the clip rather than on a document of its own: it
  //- hands back what was done and waits to be given the result (see WaveEditor).
  //- The loop range is the clip's own play region, so the selection in there and
  //- the repeat lines out on the lane are one thing in both directions
  WaveEditor(v-if="editing", :audio="editing", :values="clip?.params",
    :loopRange="loopRange", report,
    @edit="onEdit", @params="onParams", @loop-range="onLoopRange",
    @browse="browsing = 'open'", @msg="$root.message($event)")

  .sce-empty(v-else) {{empty}}

  MediaGallery(v-if="browsing", :mode="browsing", :place="mediaPlace",
    :name="mediaName", :format="mediaFormat", @pick="onPickMedia",
    @close="browsing = null")
</template>


<style lang="stylus">
.sample-clip-editor
  flex 1
  display flex
  flex-direction column
  min-height 0
  min-width 0

  .sce-name
    color #aaa
    padding 0 6px

  .sce-sep
    flex 1

  label
    color #888
    padding 0 4px

  .sce-num
    width 4em

  .sce-check
    margin 0 6px 0 0
    accent-color #cf0f76

  .sce-empty
    flex 1
    display flex
    align-items center
    justify-content center
    color #555
</style>
