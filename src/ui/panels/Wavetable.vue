<script>
import panelHost    from '../panelHost.js'
import editHost     from '../editHost.js'
import PanelCtrl    from '../PanelCtrl.vue'
import PanelFile    from '../PanelFile.vue'
import FrameEditor  from '../FrameEditor.vue'
import MediaGallery from '../../components/MediaGallery.vue'
import {saveMedia}  from '../../engine/mediaSave.js'
import {parse, baseName} from '../../engine/MediaRegistry.js'
import {docOf, docFile} from '../../engine/frameDoc.js'
import {loadDoc, docFromSamples} from '../../engine/wtWave.js'
import WaveTable, {defaultFrames, SIZE} from '../../algo/WaveTable.js'

const VOICE  = ['index', 'unison', 'detune', 'width', 'phspread']
const SHAPE  = ['spread']
const SWITCH = ['bipolar', 'smooth']


// A Wavetable oscillator at panel size, which is where its frames are AUTHORED.
//
// Which is the whole claim the frame document makes, made real: `T_k(cos t) =
// cos kt`, so a stack of transfer curves and a wavetable are the same object, and
// this is the same editor a Harmonic Distortion opens (see ui/FrameEditor.vue and
// docs/Wavetable_Editor.md).  The Fourier basis with its phase row is what that
// editor offers here that a distortion has no use for.
//
// **There is no edit mode.**  The panel IS the editor, so opening one is not a
// decision and there is nothing to cancel.  What that costs is a materialize on
// the way in: a table is normally REFERENCED (`data.src`, a library path whose
// samples never enter the project, which is what keeps a 1.4MB table out of the
// undo history and out of localStorage) and an editor can only work on a document
// the patch HOLDS.
//
// So opening takes up whatever is playing as `data.frames`, and it does that
// TRANSIENTLY -- entering leaves no undo step and no trace at all: close the
// panel without touching anything and the reference goes back.  The first real
// edit is what commits, as one entry, on the way out (see FrameEditor's
// `beforeUnmount`).
//
// Which leaves one honest cost: taking up a 256-frame table is a megabyte of
// base64 held while the panel is open, and committed to the project if anything
// is edited.  A document authored from bars or an expression is a few kilobytes,
// and that is the case this is for.
export default {
  name:       'WavetablePanel',
  components: {PanelCtrl, PanelFile, FrameEditor, MediaGallery},
  mixins:     [panelHost, editHost],

  // A toolbar over one picture: 47px of bar and the 80px every panel picture
  // floors at.  Below this the HOST scrolls -- this panel used to scroll
  // itself as well, which is two scrollbars for one panel (Joseph,
  // 2026-09-10, and see PanelStack.floor).
  panelMin:   130,
  panelIcon:  'fa-area-chart',


  // `was` is what was referenced on the way in, so closing untouched can put it
  // back and undoing a session can too (see `exit`)
  data() {return {browsing: false, was: null}},


  mounted() {this.take()},


  // An edit reaches the graph as a worker ECHO, so opening a file is not settled
  // when the pick returns -- this is what takes the new table up, and it also
  // covers a table changed from anywhere else while the panel is open.
  watch: {
    'bag.src'() {this.take()},
  },


  // Nothing was edited, so nothing should have changed.  FrameEditor's own exit
  // entry is what commits a session that WAS edited, so this only ever undoes a
  // materialize nobody used.
  beforeUnmount() {
    if (this.was && !this.$refs.frames?.dirty) this.put(this.was)
  },


  computed: {
    voice()    {return VOICE},
    shape()    {return SHAPE},
    switches() {return SWITCH},

    name() {return this.comp?.name || this.bag?.name || 'Wavetable'},


    // What is LOADED is drawn over the picture rather than named here: the
    // face's own view carries it in the top-left corner, and the panel shows
    // the same document (see ui/FrameDoc.vue, ui/Wavetable3D.vue).


    // What undoing a whole editing session has to put back besides the frames:
    // the reference this component was playing before the panel materialized it
    // (see `take`).  Without it one undo would leave the frames inline -- the
    // same sound, a much bigger project.
    //
    // And the frames CLEARED with it, which is the load-bearing half: `frames`
    // wins over `src` (a component asked to edit its frames is no longer
    // playing the file they came from), so restoring the reference while an
    // inline document is still there restores nothing at all.  It comes after
    // the editor's own op in the entry, so it is the one that lands (see
    // FrameEditor.beforeUnmount).
    exit() {
      return this.was && {
        patch:   [['set', ['data', 'src'], null],
          ['set', ['data', 'table'], null]],
        inverse: [['set', ['data', 'frames'], null],
          ['set', ['data', 'src'], this.was.src],
          ['set', ['data', 'table'], this.was.table]],
      }
    },


  },


  methods: {
    onSave() {
      this.write('Save Wave Doc', {type: 'WaveDoc', data: docFile(this.bag)})
    },


    onExport() {
      this.write('Export Wavetable',
        {type: 'WaveDocWav', data: docFile(this.bag)})
    },


    // Whatever is PLAYING, as a document the patch holds -- and that is all three
    // ways a table is held, because all three can be playing: a library file, an
    // embedded copy, and the built-in default, which is four frames.
    //
    // A file arrives as `raw` frames (samples, not a projection -- a wavetable's
    // harmonics run well past the 32 a bar row holds), except a `.skwerl-wt`,
    // which gives its real descriptions back.  That is what they are for.
    //
    // Everything reads and writes the element's BAG with its port, never
    // `comp.data` outright: on a compound's face that is the leaf behind the
    // element (or the face's own store), which is what lets this panel open on
    // the library Wavetable Osc (see panelHost and panels/index.panelFor).
    async take() {
      const d = this.bag ?? {}
      if (d.frames?.length) return

      try {
        const doc = d.src ? await loadDoc(d.src)
          : d.table ? docFromSamples(WaveTable.decodeBase64(d.table),
            d.frameSize || 2048)
            : docFromSamples(defaultFrames(), SIZE)

        // The panel may have moved to another component while that read was in
        // flight
        if (this.bag !== d) return

        this.was = {src: d.src ?? null, table: d.table ?? null}
        this.put({frames: docOf(doc).frames})

      } catch (e) {
        this.$root.message(`Could not read that table: ${e.message}`)
      }
    },


    // Transient: it reaches the graph and the worker, so the table plays, and it
    // leaves nothing on the project's stack.  `src` and `frames` are the two ways
    // to hold a table and never both -- whichever is taken up clears the other,
    // so `wanted` has one answer and the worker one table (see MediaResolve).
    put({frames = null, src = null, table = null}) {
      this.hostSet([['set', ['data', 'frames'], frames],
        ['set', ['data', 'src'], src], ['set', ['data', 'table'], table]],
      'frames')
    },


    // Opening a file means PLAY that file, which is what it means on the view's
    // own folder icon too.  Undoable, because it is a real change to the patch --
    // and the watcher above takes it straight back up, so the editor goes on
    // showing the frames of whatever is playing.
    onPick(files) {
      this.browsing = false
      const uri = files?.[0]?.uri
      if (!uri) return

      const d = this.bag ?? {}
      this.was = null           // the reference IS what is wanted now

      this.hostEdit([['set', ['data', 'src'], uri],
        ['set', ['data', 'frames'], null], ['set', ['data', 'table'], null]],
      [['set', ['data', 'src'], d.src ?? null],
        ['set', ['data', 'frames'], d.frames ?? null],
        ['set', ['data', 'table'], d.table ?? null]], 'load wavetable')
    },


    async write(title, what) {
      const name = await this.$root.prompt({title, value: this.name})
      if (!name) return

      try {
        const uri = await saveMedia(what, name)
        if (uri) this.$root.message(`Saved ${baseName(parse(uri).path)}`)

      } catch (e) {
        this.$root.message(`Could not save: ${e.message}`)
      }
    },
  },
}
</script>


<template lang="pug">
.wt-panel
  FrameEditor(ref="frames", :exit="exit")
    //- Open and Save lead the bar, as they do on every panel toolbar (see
    //- ui/PanelFile.vue)
    template(#file)
      PanelFile(openTitle="Open a wavetable or document",
        saveTitle="Save the frames to the library",
        @open="browsing = true", @save="onSave")

    //- Export is not Save: it writes a .wav table for something else to read,
    //- so it goes with the editor's own tools rather than in the file pair
    template(#tools)
      button(title="Export the frames as a .wav table", @click="onExport")
        i.fa.fa-download

  .wt-lower(v-if="!nested")
    .wt-grp
      PanelCtrl.wt-knob(v-for="p of voice", :key="p", :port="p")
    span.wt-vrule
    .wt-grp
      PanelCtrl.wt-sel(v-for="p of shape", :key="p", :port="p")
      PanelCtrl.wt-sw(v-for="p of switches", :key="p", :port="p")

  MediaGallery(v-if="browsing", kind="wavetable", title="Open Wavetable",
    @pick="onPick", @close="browsing = false")
</template>


<style lang="stylus">
.wt-panel
  display flex
  flex 1
  flex-direction column
  min-height 0
  min-width 0
  // NOT a scroll container: the host is (see PanelSlot, PanelStack), and a
  // panel that scrolled inside a panel that scrolls is two scrollbars for one
  // panel.  How short it may be is `panelMin` below.
  overflow hidden

  // Centred, as the generic panel centres a component's controls: a row of knobs
  // pinned to the left of a wide panel reads as unfinished (see PanelStack.vue)
  .wt-lower
    flex none
    display flex
    justify-content center
    align-items center
    gap 12px
    padding 6px 10px
    background #141414
    border-top 1px solid #333

  .wt-grp
    display flex
    align-items center
    gap 8px

  .wt-vrule
    flex none
    width 1px
    align-self stretch
    min-height 16px
    background #333

  .wt-knob
    flex none
    width 54px
    height 54px

  .wt-sel
    flex none
    width 90px
    height 24px

  .wt-sw
    flex none
    width 56px
    height 26px
</style>
