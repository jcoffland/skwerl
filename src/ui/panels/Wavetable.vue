<script>
import panelHost     from '../panelHost.js'
import editHost      from '../editHost.js'
import tableAudition from '../tableAudition.js'
import PanelCtrl     from '../PanelCtrl.vue'
import PanelFile     from '../PanelFile.vue'
import FrameEditor   from '../FrameEditor.vue'
import PanelView     from '../PanelView.vue'
import WaveDocEditor from '../../components/WaveDocEditor.vue'
import MediaGallery  from '../../components/MediaGallery.vue'
import {relinkFields, bagPatch} from '../../engine/relink.js'

const VOICE  = ['index', 'unison', 'detune', 'width', 'phspread']
const SHAPE  = ['spread']
const SWITCH = ['bipolar', 'smooth']


// A Wavetable oscillator at panel size: its table on show, and its knobs.
//
// Which is the frame document's claim made real: `T_k(cos t) = cos kt`, so a
// stack of transfer curves and a wavetable are the same object, and this is the
// same editor a Harmonic Distortion opens (see ui/FrameEditor.vue and
// docs/Wavetable_Editor.md).
//
// A Wavetable holds a REFERENCE to its table and nothing else (see
// docs/Wavetable_Refs.md).  So the panel shows what is playing and changes none
// of it, and the pencil opens a SESSION on the file: the document loaded into
// an editor of its own, its own undo, heard live on this oscillator, and saved
// to the file -- which every oscillator playing it then hears.  Nothing of the
// table enters the project or its undo; opening a file does, as the one step it
// always was, and so does a Save As, which points this oscillator at the file
// it wrote.
//
// Everything reads and writes the element's BAG with its port, never
// `comp.data` outright: on a compound's face that is the leaf behind the
// element (or the face's own store), which is what lets this panel open on the
// library Wavetable Osc (see panelHost and panels/index.panelFor).
//
// The tables are BANKS, and what is shown, opened and edited is the bank on
// show.
export default {
  name:       'WavetablePanel',
  components: {PanelCtrl, PanelFile, FrameEditor, PanelView, WaveDocEditor,
    MediaGallery},
  mixins:     [panelHost, editHost, tableAudition],

  // A toolbar over one picture: 47px of bar and the 80px every panel picture
  // floors at.  Below this the HOST scrolls -- this panel used to scroll
  // itself as well, which is two scrollbars for one panel (Joseph,
  // 2026-09-10, and see PanelStack.floor).
  panelMin:   130,
  panelIcon:  'fa-area-chart',


  // `editing`: the session is open (see WaveDocEditor)
  data() {return {browsing: null, editing: false}},


  // Another component in the panel: a session on this one's table ends with it
  watch: {id() {this.editing = false}},


  unmounted() {this.revert()},


  computed: {
    voice()    {return VOICE},
    shape()    {return SHAPE},
    switches() {return SWITCH},

    name() {return this.comp?.name || this.table.name || 'Wavetable'},

    // The banks, which is on show, and its table's bag
    banks()  {return this.bag?.banks ?? []},
    onShow() {return this.bag?.bank ?? 0},
    table()  {return this.banks[this.onShow] ?? {}},

    // Where a session hears its edits, and the browser what it is choosing
    // between: this oscillator, by the element's name
    auditionAt() {return {id: this.id, port: this.port}},

    // ...and what is on show outside one: the table as the face draws it, which
    // reads a file where it has one -- the document view reads only frames the
    // patch holds, and a Wavetable holds none (see ui/Wavetable3D.vue)
    waveEl() {return {ui: 'wavetable', state: this.port ?? 'wave'}},


    // What is LOADED is drawn over the picture rather than named here: the
    // face's own view carries it in the top-left corner, and the panel shows
    // the same document (see ui/FrameDoc.vue, ui/Wavetable3D.vue).
  },


  methods: {
    // Closed with nothing picked: back to the table it holds
    onClose() {
      this.browsing = null
      this.revert()
    },


    // Opening a file means PLAY that file, which is what it means on the view's
    // own folder icon too.  Undoable, because it is a real change to the patch.
    // An inline table an older project held goes with it: a reference is the
    // one way a table is held now.
    onPick(files) {
      this.browsing = null
      this.keepAudition()
      const uri = files?.[0]?.uri
      if (uri) this.pointAt(uri, 'load wavetable', files[0].name)
    },


    // ...and a session saved As, which is this bank's table from now on.  Its
    // name with it, which the file's path gives where the library's does not
    // (see engine/relink.js, which the face's own load goes through too).
    pointAt(uri, desc, name) {
      const {patch, inverse} = bagPatch(this.table,
        ['data', 'banks', this.onShow], relinkFields('wavetable', uri, name))

      this.hostEdit(patch, inverse, desc)
    },


    // --- Banks ----------------------------------------------------------------
    // As a Piano Roll's: which is on show is what plays where nothing is wired
    // to `bank`, so switching is an undoable edit (see NoteEditor.setBank)
    setBank(i) {
      i = Math.max(0, Math.min(i, this.banks.length - 1))
      if (i == this.onShow) return

      this.hostEdit([['set', ['data', 'bank'], i]],
        [['set', ['data', 'bank'], this.onShow]], 'switch bank')
    },


    // A new bank after the last, on show: the default table, or a copy of the
    // one on show
    addBank(copy) {
      const i = this.banks.length
      const b = copy ? JSON.parse(JSON.stringify(this.table))
        : {src: null, name: 'default'}

      this.hostEdit(
        [['ins', ['data', 'banks', i], b], ['set', ['data', 'bank'], i]],
        [['set', ['data', 'bank'], this.onShow], ['del', ['data', 'banks', i]]],
        copy ? 'duplicate bank' : 'add bank')
    },


    delBank() {
      if (this.banks.length < 2) return
      const i = this.onShow

      this.hostEdit(
        [['del', ['data', 'banks', i]],
          ['set', ['data', 'bank'], Math.min(i, this.banks.length - 2)]],
        [['ins', ['data', 'banks', i], this.table], ['set', ['data', 'bank'], i]],
        'delete bank')
    },
  },
}
</script>


<template lang="pug">
.wt-panel
  //- Editing: a session on the file, heard here and saved there
  WaveDocEditor(v-if="editing", :bag="table", :audition="auditionAt",
    @saved="pointAt($event, 'save wavetable')", @done="editing = false",
    @msg="$root.message($event)")

  //- ...and otherwise the table as it plays, with the pencil to start one.
  //- Open leads the bar, as it does on every panel toolbar; Save is the
  //- session's (see ui/PanelFile.vue).
  FrameEditor(v-else, :editing="false", @update:editing="editing = $event")
    template(#file)
      PanelFile(openTitle="Open a wavetable or document", :save="false",
        @open="browsing = 'open'")

    //- The banks, and which is on show: what Open opens into and the pencil
    //- edits
    template(#tools)
      span Banks:
      button(v-help="'part.banks'", @click="setBank(onShow - 1)",
        title="Previous bank") ‹
      span.wt-bank(v-help="'part.banks'") {{onShow + 1}}/{{banks.length}}
      button(v-help="'part.banks'", @click="setBank(onShow + 1)",
        title="Next bank") ›
      button(v-help="'part.banks'", @click="addBank(false)", title="Add bank") +
      button(v-help="'part.banks'", @click="addBank(true)",
        title="Duplicate bank") ⧉
      button(v-help="'part.banks'", @click="delBank",
        :disabled="banks.length < 2", title="Delete bank") ✕
      span.pb-rule
    template(#wave)
      PanelView.fe-vis(key="wave", :el="waveEl")

  .wt-lower(v-if="!nested")
    .wt-grp
      PanelCtrl.wt-knob(v-for="p of voice", :key="p", :port="p")
    span.wt-vrule
    .wt-grp
      PanelCtrl.wt-sel(v-for="p of shape", :key="p", :port="p")
      PanelCtrl.wt-sw(v-for="p of switches", :key="p", :port="p")

  MediaGallery(v-if="browsing", :mode="browsing", place="wavetable",
    :name="name", @pick="onPick", @audition="onAudition", @close="onClose")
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

  .wt-bank
    min-width 34px
    text-align center
</style>
