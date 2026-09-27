<script>
import panelHost    from '../panelHost.js'
import editHost     from '../editHost.js'
import PanelCtrl    from '../PanelCtrl.vue'
import PanelFile    from '../PanelFile.vue'
import FrameEditor  from '../FrameEditor.vue'
import MediaGallery from '../../components/MediaGallery.vue'
import {saveMediaTo} from '../../engine/mediaSave.js'
import {parse, baseName} from '../../engine/MediaRegistry.js'
import {docOf}          from '../../engine/frameDoc.js'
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
// So opening takes up whatever is playing as `data.frames`, HELD -- a step on
// its way to being one (see History.hold): close the panel without touching
// anything and it is cancelled, leaving no undo step and the reference back.
// The first real edit lands in it too and commits the two as ONE step, so
// undoing that edit gives the reference back as well (see `take`).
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


  // Not reactive: `hold`, the step the take is held in until an edit commits
  // it, and `taking`, a take on its way -- being read, or sent and not landed
  data() {return {browsing: null}},


  mounted() {this.take()},


  // An edit reaches the graph as a worker ECHO, so opening a file is not settled
  // when the pick returns -- this is what takes the new table up, and it also
  // covers a table changed from anywhere else while the panel is open.
  //
  // ...and a step taken from anywhere can put the reference back: an undo past
  // the edit that committed the frames, or an undo in this component while
  // the take is still held, which cancels it (see History.settle).  No frames
  // is that -- which the `src` watcher does not see when there was none, an
  // embedded table or the built-in one -- and they are taken up again.
  watch: {
    'bag.src'() {this.take()},

    // Frames gone, however: an undo past the commit, the take cancelled by an
    // undo that came first, the reference put back.  Arrived: the take landed.
    'bag.frames'(f) {
      if (f?.length) this.taking = false
      else this.take()
    },

    // Another component in the panel: this one's table goes back
    id() {
      this.release(false)
      this.take()
    },
  },


  // Nothing was edited, so nothing should have changed.  An edit commits the
  // take (see FrameEditor.hostEdit), so this only ever cancels a materialize
  // nobody used.
  beforeUnmount() {this.release(false)},


  computed: {
    voice()    {return VOICE},
    shape()    {return SHAPE},
    switches() {return SWITCH},

    name() {return this.comp?.name || this.bag?.name || 'Wavetable'},


    // What is LOADED is drawn over the picture rather than named here: the
    // face's own view carries it in the top-left corner, and the panel shows
    // the same document (see ui/FrameDoc.vue, ui/Wavetable3D.vue).
  },


  methods: {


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
      const bag = this.bag, d = bag ?? {}
      if (d.frames?.length || this.taking) return
      this.taking = true

      try {
        const doc = d.src ? await loadDoc(d.src)
          : d.table ? docFromSamples(WaveTable.decodeBase64(d.table),
            d.frameSize || 2048)
            : docFromSamples(defaultFrames(), SIZE)

        // Closed while that read was in flight: nothing to take up for
        if (this.$.isUnmounted) return

        // The panel may have moved to another component while that read was in
        // flight, and that one is taken up instead
        if (this.bag !== bag) {
          this.taking = false
          return this.take()
        }

        // Anything still held with the last take goes with it as one step: a
        // table loaded from the face while that one was up
        this.release(true)
        // Soft: taking a table up is nothing the user did, so an undo before
        // the first edit puts the reference back rather than stepping it
        this.hold = this.$root.holdIn(
          this.$root.scopeOf(this.id, this.port, ['data']), 'edit frames', true)

        // Recorded, so the hold has what undoes it.  `src` and `frames` are the
        // two ways to hold a table and never both -- whichever is taken up
        // clears the other, so `wanted` has one answer and the worker one table
        // (see MediaResolve).  Undoing puts back the reference, frames CLEARED,
        // since `frames` wins over `src`.
        const keys = ['src', 'table'].filter(k => d[k] != null)
        this.hostEdit([['set', ['data', 'frames'], docOf(doc).frames],
          ...keys.map(k => ['set', ['data', k], null])],
        [['set', ['data', 'frames'], null],
          ...keys.map(k => ['set', ['data', k], d[k]])], 'take frames')

      } catch (e) {
        this.taking = false
        this.$root.message(`Could not read that table: ${e.message}`)
      }
    },


    // The take made one step with what landed in it since, or put back
    release(commit) {
      this.$root.releaseHold(this.hold, commit)
      this.hold = undefined
    },


    // Opening a file means PLAY that file, which is what it means on the view's
    // own folder icon too.  Undoable, because it is a real change to the patch --
    // and the watcher above takes it straight back up, so the editor goes on
    // showing the frames of whatever is playing.
    //
    // With a take still held it commits in the same step, so undoing it gives
    // back the reference and not the frames taken up from it.
    onPick(files) {
      this.browsing = null
      const uri = files?.[0]?.uri
      if (!uri) return

      const d = this.bag ?? {}

      this.hostEdit([['set', ['data', 'src'], uri],
        ['set', ['data', 'frames'], null], ['set', ['data', 'table'], null]],
      [['set', ['data', 'src'], d.src ?? null],
        ['set', ['data', 'frames'], d.frames ?? null],
        ['set', ['data', 'table'], d.table ?? null]], 'load wavetable')
      this.release(true)
    },


    // Which of the two forms it goes out in is the dialog's Type dropdown, and
    // the only place that choice lives: a `.wav` table used to be an Export
    // button beside the pair, writing into the library (see
    // engine/mediaFormats.js, docs/File_Access.md).
    async onSave(dest) {
      this.browsing = null

      try {
        // The BAG, not a document made of it: the SAVABLE entry is what turns
        // one into a file, and the view's own Save hands it the same thing
        // (see engine/mediaSave.js, ui/mediaHolder.mediaComp)
        const uri = await saveMediaTo({type: 'WaveDoc', data: this.bag}, dest)
        this.$root.message(`Saved ${baseName(parse(uri).path)}`)

      } catch (e) {
        this.$root.message(`Could not save: ${e.message}`)
      }
    },
  },
}
</script>


<template lang="pug">
.wt-panel
  FrameEditor(ref="frames", @edited="release(true)")
    //- Open and Save lead the bar, as they do on every panel toolbar (see
    //- ui/PanelFile.vue)
    template(#file)
      PanelFile(openTitle="Open a wavetable or document",
        saveTitle="Save the frames to the library",
        @open="browsing = 'open'", @save="browsing = 'save'")

  .wt-lower(v-if="!nested")
    .wt-grp
      PanelCtrl.wt-knob(v-for="p of voice", :key="p", :port="p")
    span.wt-vrule
    .wt-grp
      PanelCtrl.wt-sel(v-for="p of shape", :key="p", :port="p")
      PanelCtrl.wt-sw(v-for="p of switches", :key="p", :port="p")

  MediaGallery(v-if="browsing", :mode="browsing", place="wavetable",
    :name="name", @pick="onPick", @save="onSave", @close="browsing = null")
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
