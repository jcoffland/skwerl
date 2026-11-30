<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import panelHost     from '../panelHost.js'
import editHost      from '../editHost.js'
import tableAudition from '../tableAudition.js'
import PanelCtrl     from '../PanelCtrl.vue'
import PanelFile     from '../PanelFile.vue'
import BankTools     from '../BankTools.vue'
import tableBank     from '../tableBank.js'
import BanksDialog   from '../../components/BanksDialog.vue'
import FrameEditor   from '../FrameEditor.vue'
import PanelView     from '../PanelView.vue'
import MediaGallery  from '../../components/MediaGallery.vue'
import registry, {parse, baseName} from '../../engine/MediaRegistry.js'
import {saveMediaTo} from '../../engine/mediaSave.js'
import {readWavetable, tableDoc} from '../../engine/wavetableFile.js'
import {defaultFrames, SIZE} from '../../algo/WaveTable.js'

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
// A Wavetable holds its table: a bank is the project's own copy of it, a
// document's frames or a .wav table's audio (see ui/tableBank.js).  The pencil
// edits the bank on show in place, as a Harmonic Distortion's are -- project
// edits, heard as they are made, a visit in the project's history -- and a
// .wav table becomes the frames it holds as it is.  Save puts the table in
// your library, and the bank remembers it came from there (`from`).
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
  components: {PanelCtrl, PanelFile, BankTools, FrameEditor, PanelView,
    MediaGallery, BanksDialog},
  mixins:     [panelHost, editHost, tableAudition, tableBank],

  // A toolbar over one picture: 47px of bar and the 80px every panel picture
  // floors at.  Below this the HOST scrolls -- this panel used to scroll
  // itself as well, which is two scrollbars for one panel (Joseph,
  // 2026-09-10, and see PanelStack.floor).
  panelMin:   130,
  panelIcon:  'fa-area-chart',


  // `editing`: the pencil is down
  data() {return {browsing: null, editing: false}},


  // Another component in the panel: editing ends with the one it was on
  watch: {id() {this.editing = false}},


  unmounted() {this.revert()},


  computed: {
    voice()    {return VOICE},
    shape()    {return SHAPE},
    switches() {return SWITCH},

    name() {return this.comp?.name || this.bank.name || 'Wavetable'},

    // The banks are every bank holder's (see banks.js); `bank` is the one on
    // show's table
    at()     {return ['data']},

    // Where the browser is heard: this oscillator, by the element's name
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
    // own folder icon too: the bank on show a copy of it, undoably.  A set, or
    // several picked, go after the last bank instead (see banks.openBanks).
    onPick(files) {
      this.browsing = null
      const f = files?.[0]
      if (f) this.openBanks(files.map(f => f.uri), () => {
        this.keepAudition()
        return this.loadTable(f.uri, this.onShow)
      })
    },


    // The pencil: a .wav table -- or the built-in one -- is the frames it
    // holds before it is edited, as one step
    async setEditing(on) {
      if (on && !this.bank.frames) {
        const [it] = this.bank.src ? await readWavetable(this.bank.src) : [null]
        const at   = [...this.listAt, this.onShow]
        this.banksEdit([['set', at, {name: this.bank.name,
          frames: tableDoc(it ?? this.blankTable()).frames}]],
          [['set', at, this.bank]], 'edit wavetable')
      }

      this.editing = on
    },


    blankTable() {return {data: defaultFrames(), size: SIZE}},


    // Into your library, and the bank remembers it came from there
    async onSave(dest) {
      this.browsing = null
      const b = this.bank

      try {
        const uri = await saveMediaTo({type: 'WaveDoc', data: {items: [b.frames
          ? {name: b.name, frames: b.frames} : {name: b.name, src: b.src}]}},
          dest)
        this.$root.message(`Saved ${baseName(parse(uri).path)}`)

        const rec = dest.format?.id != 'wav' && await registry.item(uri)
        if (rec?.head) {
          const at = [...this.listAt, this.onShow, 'from']
          this.banksEdit([['set', at, {id: rec.id, version: rec.head}]],
            [['set', at, b.from]], 'save wavetable')
        }

      } catch (e) {this.$root.message(`Could not save: ${e.message}`)}
    },

  },
}
</script>


<template lang="pug">
.wt-panel
  //- The table as it plays, and the pencil to edit it.  Open leads the bar,
  //- as it does on every panel toolbar (see ui/PanelFile.vue).
  FrameEditor(:editing="editing", @update:editing="setEditing")
    template(#file)
      PanelFile(openTitle="Open a wavetable or document",
        @open="browsing = 'open'", @save="browsing = 'save'")

    //- The banks, and which is on show: what Open opens into and the pencil
    //- edits -- and, editing, the way back
    template(#tools)
      button(v-if="editing", v-help="'tool.back'", title="Done editing",
        @click="editing = false")
        i.fa.fa-chevron-left
      BankTools(:count="banks.length", :shown="onShow",
        :help="'ui/WavetablePanel:part.banks'", @bank="setBank", @add="addBank",
        @del="delBank", @clear="clearBanks", @manage="managing = true")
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
    :name="name", @pick="onPick", @save="onSave", @audition="onAudition",
    @close="onClose")
  BanksDialog(v-if="managing", :host="this", @close="managing = false")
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
