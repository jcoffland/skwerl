<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import panelHost   from '../panelHost.js'
import stateSub    from '../stateSub.js'
import nesBank     from '../nesBank.js'
import PanelFile   from '../PanelFile.vue'
import PanelSteps  from '../PanelSteps.vue'
import docEditor   from '../docEditor.js'
import editorKeys  from '../editorKeys.js'
import BankTools   from '../BankTools.vue'
import BanksDialog from '../../components/BanksDialog.vue'
import NesSeqRow   from '../NesSeqRow.vue'
import NesFxList   from '../NesFxList.vue'
import NesDmcLayer from '../NesDmcLayer.vue'
import PanelCtrl   from '../PanelCtrl.vue'
import Input       from '../../components/Input.vue'
import Select      from '../../components/Select.vue'
import NumberField from '../NumberField.vue'
import {plain}     from '../banks.js'
import {pubState}  from '../../engine/CompoundMap.js'
import {SEQS, TARGETS, CHANNELS, MAX_LAYERS, VOLUME_MODES, blankLayer,
  layerAt} from '../../algo/nesInst.js'

const KNOBS  = ['vibrato', 'glide', 'tremolo', 'bend']
const LABELS = ['Pulse 1', 'Pulse 2', 'Triangle', 'Noise', 'DMC']
const order  = t => TARGETS.indexOf(t)
const FADE   = {min: 0, max: 255, step: 1}
const FLOORS = {1: 'at 1', 0: 'to 0'}
const inside = (path, at) => at.every((k, i) => path[i] == k)


// An NES Instrument at panel size: the banks, the preset on show's name, and
// a tab for each of the chip's channels -- the layer on it, its sequences (a
// row each, see ui/NesSeqRow.vue) or, for the DMC, its sample (see
// ui/NesDmcLayer.vue), and its effects (ui/NesFxList.vue).  A tab's
// switch turns its layer on and off, keeping it; one never used is drawn
// blank, and the first edit to it puts it in, on.  A bank is one preset:
// Open and Save are ui/nesBank.js's.
export default {
  name:       'NESInstrumentPanel',
  components: {PanelFile, PanelSteps, BankTools, BanksDialog, NesSeqRow,
    NesFxList, NesDmcLayer, PanelCtrl, Input, Select, NumberField},
  // Its edits are steps of the panel's own, undone from inside it one at a
  // time, from the bar or with Ctrl-Z while it has the keyboard (see
  // ui/docEditor.js, ui/editorKeys.js)
  mixins:     [panelHost, stateSub, nesBank, docEditor, editorKeys],

  panelMin:   320,
  panelIcon:  'fa-gamepad',


  // One sweep switch for every grid, on the bar (see BarGrid, barSweep); and
  // the layer views' edits through this panel, which puts in a layer an edit
  // reaches into that is not there yet
  provide() {
    return {
      barSweep: () => this.sweep,
      editHost: {
        hostEdit:    (patch, inverse, desc) =>
          this.layerEdit(patch, inverse, desc),
        hostPreview: patch => this.hostPreview(this.making(patch)
          ? [['set', this.layersAt, this.made], ...patch] : patch),
        hostSet:     (patch, desc) => this.hostSet(patch, desc),
      },
    }
  },


  // The channel on show is the panel's, not the preset's.  The bank playing
  // and the step each sequence of each layer is on, as the face has them.
  data() {
    return {sweep: false, tab: 0, playing: -1,
      steps: new Array(MAX_LAYERS * SEQS.length).fill(-1)}
  },


  computed: {
    at()       {return ['data']},
    docDesc()  {return 'edit NES instrument'},
    editID()   {return this.id},          // a panel's, not a view's compID
    seqs()     {return SEQS},
    knobs()    {return KNOBS},
    labels()   {return LABELS},
    modes()    {return VOLUME_MODES},
    fadeSpec() {return FADE},
    floors()   {return FLOORS},
    name()     {return this.bank?.name ?? ''},
    layers()   {return this.bank?.layers ?? []},
    bankAt()   {return [...this.at, 'banks', this.onShow]},
    layersAt() {return [...this.bankAt, 'layers']},
    target()   {return CHANNELS[this.tab]},

    // Each channel's layer index, -1 for none
    index()  {return CHANNELS.map((_, c) => layerAt(this.layers, c))},
    on()     {return this.index.map(i => 0 <= i && !this.layers[i].off)},
    li()     {return this.index[this.tab]},

    // The layer on show, or a blank one for a channel that has none
    layer()  {return this.layers[this.li] ?? blankLayer(this.target)},

    // ...and where it is, or would be put in: after the channels before it.
    // Pulse 2 with no pulse 1 brings one, switched off.
    slot() {
      if (0 <= this.li) return this.li
      const n = this.layers.filter(l => order(l.target) <= order(this.target))
        .length
      return this.tab == 1 && !n ? 1 : n
    },

    layerPath() {return [...this.layersAt, this.slot]},

    // The layers with the one on show put in
    made() {
      const list = plain(this.layers)
      if (this.tab == 1 && this.slot == 1 && this.index[0] < 0)
        list.splice(0, 0, {...blankLayer('pulse'), off: true})
      list.splice(this.slot, 0, blankLayer(this.target))
      return list
    },

    // The steps lit are the bank on show's only
    lit() {
      return this.li < 0 || 0 <= this.playing && this.playing != this.onShow
        ? null : this.steps.slice(this.li * SEQS.length)
    },

    // The element it was opened from: on a compound's face that is the
    // element's own name, not the leaf's
    subIndexes() {
      return [pubState(this.comp, this.ui?.state ?? 'play')?._index]
    },
  },


  watch: {
    // Another preset on show, or loaded into it: its first layer that is on
    bank: {immediate: true, handler() {
      this.tab = Math.max(0, this.on.indexOf(true))
    }},
  },


  methods: {
    onMessage(msg) {
      const d = msg.data
      this.playing = d[0]
      this.steps   = Array.from(d.subarray(1))
    },


    rename(v) {this.renameBank(this.onShow, v, 'rename instrument')},


    // A preset-wide setting; FamiTracker's own is said by leaving it out
    setPreset(key, value, none) {
      const at  = [...this.bankAt, key]
      const was = this.bank?.[key]
      if (value != (was ?? none))
        this.banksEdit([value == none ? ['del', at] : ['set', at, value]],
          [was == undefined ? ['del', at] : ['set', at, was]], key)
    },


    // An edit into a layer that is not there yet puts it in first
    making(patch) {
      return this.li < 0 &&
        patch.some(([, path]) => inside(path, this.layerPath))
    },


    layerEdit(patch, inverse, desc) {
      if (!this.making(patch)) return this.hostEdit(patch, inverse, desc)

      this.banksEdit([['set', this.layersAt, this.made], ...patch],
        [...inverse, ['set', this.layersAt, plain(this.layers)]], desc)
    },


    // A channel's layer on or off; one that is not there yet goes in, on
    toggle(c) {
      this.tab = c
      const i  = this.index[c]
      const what = `${LABELS[c]} ${this.on[c] ? 'off' : 'on'}`

      if (i < 0)
        return this.banksEdit([['set', this.layersAt, this.made]],
          [['set', this.layersAt, plain(this.layers)]], what)

      const at = [...this.layersAt, i, 'off']
      if (this.on[c]) this.banksEdit([['set', at, true]], [['del', at]], what)
      else this.banksEdit([['del', at]], [['set', at, true]], what)
    },
  },
}
</script>


<template lang="pug">
.nes-panel(tabindex="-1", @keydown="onKeys", @pointerdown="takeFocus")
  .np-bar.panel-bar
    PanelFile(openTitle="Open an NES instrument",
      saveTitle="Save this instrument to the library",
      @open="browsing = 'open'", @save="saveToLibrary")
    PanelSteps(:undoable="hostUndoable", :redoable="hostRedoable",
      :undoDesc="hostUndoDesc", :redoDesc="hostRedoDesc",
      @undo="hostUndo", @redo="hostRedo")
    span.pb-rule
    BankTools(:count="banks.length", :shown="onShow", :playing="playing",
      :help="'ui/NESInstrumentPanel:part.banks'", @bank="setBank",
      @add="addBank", @del="delBank", @clear="clearBanks", @manage="managing = true")
    Input.np-name(:modelValue="name", format="null", placeholder="name",
      title="The instrument's name", @change="rename")
    span.pb-rule
    //- A label and its control wrap together
    span.np-opt
      label Volume
      Select.np-mode(:modelValue="bank?.volume ?? 'scale'", :choices="modes",
        title="How velocity meets the volume: scaled, capped or taken off",
        @change="setPreset('volume', $event, 'scale')")
    span.np-opt
      label Fade
      NumberField.np-fade(:modelValue="bank?.fade ?? 0", :spec="fadeSpec",
        format="uint", title="Frames a step after key-up: 0, a release point",
        @change="setPreset('fade', Math.round($event), 0)")
    span.np-opt
      label Floor
      Select.np-floor(:modelValue="bank?.floor ?? 1", :choices="[1, 0]",
        :labels="floors", title="How low a sounding note's volume goes",
        @change="setPreset('floor', $event, 1)")
    span.pb-rule
    button(:class="{on: sweep}", @click="sweep = !sweep",
      title="A drag sets every step it crosses") Sweep

  //- A tab a channel, joined to the layer under it as a tab is
  .np-tabs
    .np-tab(v-for="(l, c) in labels", :key="c",
      :class="{shown: c == tab, off: !on[c]}", @click="tab = c")
      i.fa.fa-power-off.np-power(@click.stop="toggle(c)",
        :title="on[c] ? 'Switch it off' : 'Switch it on'")
      | {{l}}

  .np-layer(:class="{off: !on[tab]}")
    NesDmcLayer(v-if="target == 'dmc'", :key="`dmc${onShow}`",
      :compID="id", :port="port", :comp="comp", :ui="ui", :at="layerPath",
      :layer="layer")
    .np-rows(v-else)
      NesSeqRow(v-for="(s, i) in seqs", :key="s", :compID="id", :port="port",
        :name="s", :seq="layer[s]", :at="[...layerPath, s]",
        :step="lit ? lit[i] : -1")

    NesFxList(:compID="id", :port="port", :at="[...layerPath, 'fx']",
      :fx="layer.fx", :target="target")

  //- What belongs to the component, along the bottom as on every panel
  .np-lower(v-if="!nested")
    PanelCtrl.np-knob(v-for="k in knobs", :key="k", :port="k")

  MediaGallery(v-if="browsing", :mode="browsing", :place="mediaPlace",
    :name="mediaName", @pick="onPickMedia", @save="onSaveMedia",
    @audition="onAuditionMedia", @close="onCloseBrowser")
  BanksDialog(v-if="managing", :host="this", @close="managing = false")
</template>


<style lang="stylus">
// As tall as what it holds: the bottom panel scrolls it
.nes-panel
  display flex
  flex 1 0 auto
  flex-direction column
  min-width 0
  outline none                    // focused for Ctrl-Z, not to be drawn round

  .np-bar
    flex-wrap wrap
    align-items center
    gap 4px
    padding 3px 8px

  .np-name
    width 140px

  .np-opt
    display flex
    align-items center
    gap 4px

  .np-mode
    width 84px
    height 22px

  .np-fade
    width 40px

  .np-floor
    width 64px
    height 22px

  .np-tabs
    flex none
    display flex
    gap 2px
    padding 6px 8px 0
    background var(--bar-bg)
    border-bottom 1px solid var(--bar-edge)

  // Shown, it is the layer's own colour and covers the line under the row
  // On, a channel is lit: a green line along the top and a green switch.
  // Off, it is dark: a grey switch, its name dim, the tab sunk.  The one on
  // show is open into the layer under it, either way.
  .np-tab
    display flex
    align-items center
    gap 6px
    margin-bottom -1px
    padding 4px 12px
    font-size 12px
    color var(--bar-ink)
    background var(--button)
    border 1px solid var(--bar-edge)
    border-top 2px solid #4ade80
    border-radius 4px 4px 0 0
    cursor pointer

    .np-power
      color #4ade80

    &.off
      color #556
      background #161616
      border-top-color var(--bar-edge)

      .np-power
        color #444

    &.shown
      background var(--field)
      border-bottom-color var(--field)

    &.shown.off
      color #789

    // After the two above, and as specific, so it wins over both
    & .np-power:hover
      color var(--face-tool-hot)

  .np-power
    font-size 11px

  .np-layer
    background var(--field)

    &.off .np-rows
      opacity 0.55

  .np-rows
    display grid
    grid-template-rows repeat(5, 48px)

  .np-lower
    flex none
    display flex
    justify-content center
    align-items center
    gap 12px
    padding 6px 10px
    background var(--bar-bg)
    border-top 1px solid var(--bar-edge)

  .np-knob
    flex none
    width 54px
    height 54px
</style>
