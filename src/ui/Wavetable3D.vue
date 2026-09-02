<script>
import drawWaveTable    from './WaveTableView.js'
import elBox           from './elBox.js'
import voiceDraw        from './voiceDraw.js'
import {valOf}          from './voiceValues.js'
import MediaGallery     from '../components/MediaGallery.vue'
import mediaPreview     from '../engine/mediaPreview.js'
import {parse, stemName} from '../engine/MediaRegistry.js'
import WaveTable, {defaultFrames} from '../algo/WaveTable.js'
import resolveMedia, {audition} from '../engine/MediaResolve.js'
import {elValue, elDataPath} from '../components/uiElement.js'
import {docKey, docPreview} from '../engine/frameDoc.js'
import {ctrlKey} from './pointer.js'


// Front-panel display for the Wavetable component: the table in 3D with the
// wave each voice is playing emphasized in front of it.  The shape comes from
// config.data (a media path, an embedded table, or the built-in default) and
// the index from the component's state message, which carries one per voice --
// sweep it per note and every note shows where it has got to, in its own color.
//
// The message rather than the `index` port, even though the port publishes the
// same thing: a library Wavetable Osc is a LINKED compound, whose face has no
// inner component to subscribe to.  State is the only channel that reaches it.
//
// Browsing/loading commits one `edit`, so it is a single undo step: only
// src/name persist, and MediaResolve fetches the samples from there.
export default {
  name:       'Wavetable3D',
  panel:      true,
  panelIcon:  'fa-signal',
  // Its own panel, asked for rather than opened: the canvas takes the press to
  // answer the CLICK itself, so the grid never sees it (see UIView.onOpenPanel).
  // The view does not spin -- it is drawn from one fixed angle -- whatever the
  // comment here used to say.
  emits:      ['open'],
  mixins:     [voiceDraw, elBox],
  liveInputs: ['bipolar'],
  components: {MediaGallery},


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    config: {type: Object, default: {}},
    ui:     {type: Object, default: {}},
  },


  data() {return {preview: null, index: null, browsing: false, busy: false}},


  // Not reactive: audition bookkeeping only
  created() {
    this.auditioning = false
    this.token       = 0
  },


  computed: {
    data() {return elValue(this.comp, this.ui) ?? {}},
    name() {return this.data.name || 'default'},


    // Unipolar output swings about the floor of the box rather than its middle.
    // A component with no such port -- an LFO table in the gallery -- is
    // bipolar, which is what every table is stored as.
    bipolar() {return 0.5 < this.live('bipolar', 1)},


    // The wave each sounding voice is on, the current one last so it draws in
    // front.  Voices on the same frame are one line, not sixteen.
    marks() {
      const d   = this.index
      const set = this.comp?.inputs?.index?.value ?? 0   // nothing sounding
      const ms  = this.voiceDraws(d, vo => ({index: valOf(d, vo) ?? set}))

      return ms.map((m, i) => ({...m, live: i == ms.length - 1}))
    },
  },


  watch: {
    data: {handler() {this.build()}, deep: true},
  },


  mounted() {
    this.$root.engine.addMsgListener(this.config._index, this.onMessage)
    this.build()
  },


  unmounted() {
    this.revert()
    this.$root.engine.removeMsgListener(this.config._index, this.onMessage)
  },


  methods: {
    // Ctrl is the grid's copy drag: leave the press alone so it gets there
    grabbed(e) {return !ctrlKey(e)},
    onDown(e)  {if (this.grabbed(e)) e.stopPropagation()},


    // On the face, a click opens the panel -- there is a bigger place to look at
    // the table, and going straight to the browser meant there was no way to
    // look at the one you already had.  IN the panel there is nowhere further to
    // go, so a click there browses, which is what it always did.
    onClick(e) {
      if (!this.grabbed(e)) return
      if (this.roomy) this.browsing = true
      else this.$emit('open')
    },


    onMessage(msg) {
      this.index = msg.data
      this.redraw()
    },


    // Preview of whatever the component is currently playing.  A library table
    // uses whatever preview that source has; anything else is reduced here.
    // Only rebuild when the table itself changed -- the deep watch also fires
    // for name and frameSize.
    async build() {
      const d    = this.data
      const b64  = d.table || ''
      const size = d.frameSize || 2048
      const doc  = d.frames?.length ? docKey(d.frames) : 0
      const sig  = `${d.src}|${size}|${b64.length}|${b64.slice(0, 48)}|${doc}`
      if (sig == this.sig) return
      this.sig   = sig

      try {
        // A document held inline, which is what this component holds once its
        // frames are being authored rather than referenced (see
        // engine/frameDoc.js).  Drawn from the descriptions, as the library's own
        // preview of the same file is.
        if (doc) this.preview = docPreview(d.frames)
        else if (d.src) this.preview = await mediaPreview(d.src)
        else if (b64)
          this.preview = WaveTable.preview(WaveTable.decodeBase64(b64), size)
        else this.preview = WaveTable.preview(defaultFrames(), 2048)

      } catch (e) {
        this.preview = null
      }

      this.$nextTick(() => this.draw())
    },


    draw() {
      if (this.$refs.canvas)
        drawWaveTable(this.$refs.canvas, this.preview,
          {marks: this.marks, bipolar: this.bipolar})
    },


    // Hear a table while browsing.  Worker only, so it leaves no undo entry;
    // the token drops responses a newer selection has overtaken.
    async onAudition(file) {
      const token = ++this.token
      this.busy   = true

      if (await audition(this.compID, this.port, file.uri, this.$root.engine) &&
          token == this.token) this.auditioning = true

      if (token == this.token) this.busy = false
    },


    // Back to whatever is committed: the resolver notices the worker holds a
    // table the config doesn't ask for and reloads the right one
    revert() {
      this.token++
      this.busy = false
      if (!this.auditioning) return
      this.auditioning = false
      resolveMedia(this.$root.graph, this.$root.engine)
    },


    onClose() {
      this.browsing = false
      this.revert()
    },


    // One undoable edit, carrying the table's identity only.  The samples stay
    // out of it: the undo history is saved with the project, so a patch
    // holding a 1.4MB table would be stored twice and overrun localStorage.
    // MediaResolve refetches them whenever `src` changes -- and it resolves to
    // the table already auditioning, so the sound doesn't drop out.
    // A table at a time: the gallery selects several, this holds one
    onPick(files) {this.load(files[0].uri, files[0].name)},


    // Dropped from the library (see UIView): the same commit, no browser open
    onMediaDrop(uri) {this.load(uri, stemName(parse(uri).path))},


    load(uri, name) {
      this.browsing    = false
      this.auditioning = false
      this.busy        = false
      this.token++               // strand any audition still in flight

      const d    = this.data
      const at   = elDataPath(this.comp, this.ui)
      // `frames` goes too, and that is the whole state machine: OPENING a file
      // means play that file, whether or not this component was holding its own
      // frames.  The pencil means the other thing -- take up what is playing --
      // and between them there is no third state and nothing to cancel.
      const next = {src: uri, table: null, frames: null,
        name: stemName(name)}
      const patch = [], inverse = []

      for (const [key, value] of Object.entries(next)) {
        patch.push(['set', [...at, key], value])
        inverse.push(['set', [...at, key], d[key] ?? null])
      }

      this.$root.command('edit',
        {id: this.compID, port: this.port, patch, inverse,
          desc: 'load wavetable'})
    },


  },
}
</script>


<template lang="pug">
.wavetable-3d
  canvas(ref="canvas", @pointerdown="onDown", @click="onClick",
    :title="roomy ? 'Click to browse wavetables' : 'Click to open'")
  .wt-label {{name}}
  //- How the table is changed, wherever this is drawn -- the same folder a
  //- Sampler's plot carries, in the same corner (see WaveformPlot).  The whole
  //- canvas used to be the button, which left no way to just look at the table.
  .wt-tools(v-if="compID", @pointerdown.stop)
    i.fa.fa-folder-open(title="Browse wavetables",
      @click.stop="browsing = true")
  .wt-busy(v-if="busy")
  MediaGallery(v-if="browsing", kind="wavetable", :src="data.src",
    @pick="onPick", @audition="onAudition", @close="onClose")
</template>


<style lang="stylus">
.wavetable-3d
  position relative
  display flex
  flex 1
  min-height 0
  width 100%
  height 100%
  background #000

  > canvas
    flex 1
    min-height 0
    height 100%
    width 100%
    display block

  .wt-tools
    position absolute
    right 5px
    top 3px
    z-index 2
    display flex
    gap 10px

    i
      color #9cf
      cursor pointer
      text-shadow 0 0 3px #000

      &:hover
        color #fff

  .wt-label
    position absolute
    left 4px
    top 2px
    color #7aa
    font-size 10px
    pointer-events none
    max-width 60%
    white-space nowrap
    overflow hidden
    text-overflow ellipsis

  .wt-busy
    position absolute
    inset 0
    background rgba(0, 0, 0, 0.4)
</style>
