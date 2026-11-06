<script>
import drawWaveTable    from './WaveTableView.js'
import {rescaling} from './Canvas.js'
import elBox           from './elBox.js'
import stateSub        from './stateSub.js'
import editHost        from './editHost.js'
import voiceDraw        from './voiceDraw.js'
import {valOf, curOf}   from './voiceValues.js'
import MediaGallery     from '../components/MediaGallery.vue'
import FaceFrame        from './FaceFrame.vue'
import tableBank        from './tableBank.js'
import mediaPreview     from '../engine/mediaPreview.js'
import {relinkFields, bagPatch} from '../engine/relink.js'
import WaveTable, {defaultFrames, posBank, posIndex} from '../algo/WaveTable.js'
import tableAudition    from './tableAudition.js'
import {elValue, elDataPath} from '../components/uiElement.js'
import {docKey, docPreview} from '../engine/frameDoc.js'
import {ctrlKey} from './pointer.js'
import {carry} from '../engine/carry.js'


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
//
// What is drawn and loaded into is a bank: in a panel the one on show, which is
// what the panel edits, and on a face the one PLAYING where `bank` is wired --
// the newest voice's, kept through a silence.  On a face it sits in the frame
// every file-playing face has: the banks and the folder over it, the table's
// name under it (see FaceFrame.vue).  A voice's state value carries
// its bank as well (see WaveTable.wavePos), and each voice's wave is drawn from
// the table of its own bank, in its own color.


// A bank's table as an identity, so a preview is built only when it changes --
// the deep watch also fires for a name
const sigOf = d => {
  const b64 = d.table || ''
  const doc = d.frames?.length ? docKey(d.frames) : 0
  return `${d.src}@${d.item | 0}|${d.frameSize || 2048}|${b64.length}|` +
    `${b64.slice(0, 48)}|${doc}`
}


// ...and its preview.  A library table uses whatever preview that source has;
// anything else is reduced here.  A document held inline is drawn from the
// descriptions, as the library's own preview of the same file is (see
// engine/frameDoc.js).
async function previewOf(d) {
  try {
    if (d.frames?.length) return docPreview(d.frames)
    if (d.src) return await mediaPreview(d.src, d.item | 0)
    if (d.table)
      return WaveTable.preview(WaveTable.decodeBase64(d.table), d.frameSize || 2048)
    return WaveTable.preview(defaultFrames(), 2048)

  } catch (e) {
    return null
  }
}


export default {
  name:       'Wavetable3D',
  panel:      true,
  panelIcon:  'fa-signal',
  // Its own panel, asked for rather than opened: the canvas takes the press to
  // answer the CLICK itself, so the grid never sees it (see UIView.onOpenPanel).
  // The view does not spin -- it is drawn from one fixed angle -- whatever the
  // comment here used to say.
  emits:      ['open'],
  mixins:     [voiceDraw, elBox, stateSub, editHost, tableAudition, tableBank,
    rescaling()],
  liveInputs: ['bipolar'],
  components: {MediaGallery, FaceFrame},


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    config: {type: Object, default: {}},
    ui:     {type: Object, default: {}},
  },


  // `playing`: the newest voice's bank, -1 where nothing is wired to `bank`
  data() {return {index: null, playing: -1, browsing: false, busy: false}},


  // Not reactive: a preview per bank, drawn imperatively, and each kept by the
  // identity of the table it shows
  created() {
    this.previews = []
    this.made     = new Map
  },


  computed: {
    // The element's bag, and the bank drawn from it
    bag()  {return elValue(this.comp, this.ui) ?? {}},
    at()   {return elDataPath(this.comp, this.ui)},

    shown() {
      const p = this.playing
      return this.roomy || !this.bag.banks?.[p] ? this.bag.bank ?? 0 : p
    },

    data() {return this.bag.banks?.[this.shown] ?? {}},
    auditionAt() {return {id: this.compID, port: this.port}},
    name() {return this.data.name || 'default'},


    // Unipolar output swings about the floor of the box rather than its middle.
    // A component with no such port -- an LFO table in the gallery -- is
    // bipolar, which is what every table is stored as.
    bipolar() {return 0.5 < this.live('bipolar', 1)},


    // The wave each sounding voice is on, and in which bank -- -1 being the
    // one on show -- the current one last so it draws in front.  Voices on the
    // same frame are one line, not sixteen.  Nothing sounding is the knob, on
    // the bank drawn.
    marks() {
      const d   = this.index
      const set = this.comp?.inputs?.index?.value ?? 0
      const ms  = this.voiceDraws(d, vo => {
        const v = valOf(d, vo)
        const b = v == undefined ? this.shown : posBank(v)
        return {index: posIndex(v ?? set), bank: b < 0 ? this.bag.bank ?? 0 : b}
      })

      return ms.map((m, i) => ({...m, live: i == ms.length - 1}))
    },
  },


  watch: {
    'bag.banks': {handler() {this.build()}, deep: true},
    shown() {this.draw()},
  },


  mounted()   {this.build()},
  unmounted() {this.revert()},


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
      const v = valOf(msg.data, curOf(msg.data))
      if (v != undefined) this.playing = posBank(v)

      this.index = msg.data
      this.redraw()
    },


    // A preview of every bank, built again only for a bank whose table changed
    async build() {
      const banks = this.bag.banks?.length ? this.bag.banks : [{}]
      const sigs  = banks.map(sigOf)
      const sig   = sigs.join('\n')
      if (sig == this.sig) return
      this.sig    = sig

      const was = this.made
      const out = await Promise.all(sigs.map((s, i) =>
        was.get(s) ?? previewOf(banks[i])))
      if (sig != this.sig) return            // overtaken by a newer edit

      this.made     = new Map(sigs.map((s, i) => [s, out[i]]))
      this.previews = out
      this.$nextTick(() => this.draw())
    },


    // The bank drawn, and each voice's wave over it from its own bank's table
    draw() {
      const p = this.previews
      if (!this.$refs.canvas) return

      drawWaveTable(this.$refs.canvas, p[this.shown], {bipolar: this.bipolar,
        hue: this.hue, marks: this.marks.filter(m => p[m.bank])
          .map(m => ({...m, preview: p[m.bank]}))})
    },


    onClose() {
      this.browsing = false
      this.revert()
    },


    // One undoable edit, carrying the table's identity only.  The samples stay
    // out of it: a patch holding a 1.4MB table puts it on the undo history.
    // MediaResolve refetches them whenever `src` changes -- and it resolves to
    // the table already auditioning, so the sound doesn't drop out.
    // A table into the bank on show; a set, or several picked, after the last
    // bank (see banks.openBanks)
    onPick(files) {
      this.browsing = false
      this.openBanks(files.map(f => f.uri),
        () => this.load(files[0].uri, files[0].name))
    },


    // Dropped from the library (see UIView): the same, no browser open
    onMediaDrop(uri, uris = [uri]) {
      return this.openBanks(uris, () => this.load(uri))
    },


    async load(uri, name) {
      this.browsing = false
      this.keepAudition()

      // Which fields go with `src`, and why, is shared with the Sampler and
      // with the error panel that replaces a missing file (see engine/relink.js)
      const fields = relinkFields('wavetable', await carry(uri), name)
      const {patch, inverse} = bagPatch(this.data, [...this.at, 'banks',
        this.shown], fields)

      this.hostEdit(patch, inverse, 'load wavetable')
    },


  },
}
</script>


<template lang="pug">
.wavetable-3d
  //- The folder in the frame: the whole canvas used to be the button, which
  //- left no way to just look at the table.  Not in the panel, whose toolbar
  //- has Open (see panels/Wavetable.vue).
  FaceFrame(:count="banks.length", :shown="onShow", :playing="playing",
    :name="name", :browse="compID ? 'Browse wavetables' : ''", :bare="roomy",
    @bank="setBank", @open="browsing = true")
    canvas(ref="canvas", @pointerdown="onDown", @click="onClick",
      :title="roomy ? 'Click to browse wavetables' : 'Click to open'")
  .wt-busy(v-if="busy")
  MediaGallery(v-if="browsing", place="wavetable", :src="data.src",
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

  canvas
    height 100%
    width 100%
    display block

  .wt-busy
    position absolute
    inset 0
    background var(--busy)
</style>
