<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import panelHost    from '../panelHost.js'
import PanelView    from '../PanelView.vue'
import PanelCtrl    from '../PanelCtrl.vue'
import PanelCtrls   from '../PanelCtrls.vue'
import PanelFile    from '../PanelFile.vue'
import Select       from '../../components/Select.vue'
import MediaGallery from '../../components/MediaGallery.vue'
import eqApply      from '../eqApply.js'
import PRESETS, {FLAT} from '../../engine/eqPresets.js'
import {bandCount}  from '../../algo/eqBands.js'
import {saveMediaTo} from '../../engine/mediaSave.js'
import {parse, baseName} from '../../engine/MediaRegistry.js'

const PICK = '—'          // the dropdown's resting label: nothing picked

// Row heights, and the gap between rows, mirroring the proportions the face
// was laid out at (see src/faces/EQ.json): the type select tallest, `dom` just
// under it, the three numbers shortest -- and a real gap, so a column reads as
// five rows rather than as one block.  Bigger here than on the face, this
// being a panel, but in the same order and with the same spread.
// The gap between them is the stylesheet's, there being nowhere for Stylus to
// read a number from here.
const ROW_H = {type: 22, dom: 22, freq: 12, res: 12, gain: 12}


// An EQ at panel size: a toolbar, the curve across the whole panel, a column
// per band under it, and the globals off to the side of them.
//
// This file exists for the columns.  The generic panel is the clicked view over
// a bar of every control (see PanelStack), and every control here is five per
// band -- which wraps into rows of numbers with nothing to say which band any of
// them belongs to.  A column per band is the arrangement the component's face
// already has, and at panel size there is room to label the rows as well.
//
// As many columns as the component HAS, so this is the four-band EQ's panel as
// well as the eight's (see panels/EQ4.vue, algo/eqBands.js).
//
// Five rows, not four: `dom` is per band, so it belongs in the band's own
// column beside its type.  `basis` is the whole EQ's and sits with the other
// globals -- adding a control to the class means naming it in one of those two
// places, or the panel silently leaves it out.
//
// The controls are the face's own -- same widget, same format, same band color
// (see PanelCtrl) -- so nothing about a band is stated twice.
//
// Settings live in PORT VALUES, not in `config.data`, so the presets and the
// save/load here go through `set-value` rather than through any of the media
// mixins (see engine/eqFile.js).
export default {
  name:       'EQPanel',
  components: {PanelView, PanelCtrl, PanelCtrls, PanelFile, Select,
    MediaGallery},
  mixins:     [panelHost, eqApply],

  // The curve, its bands and a bar: the host scrolls below this rather than
  // this panel scrolling inside a panel that also scrolls (see
  // PanelStack.floor)
  panelMin:   200,
  panelIcon:  'fa-sliders',


  data() {return {browsing: null, picked: PICK}},


  computed: {
    bands()   {return [...Array(bandCount(this.comp?.inputs)).keys()]},
    rows()    {return ['type', 'dom', 'freq', 'res', 'gain']},
    presets() {return [PICK, ...Object.keys(PRESETS)]},
  },


  methods: {
    // The row names are the ports' own, which reads well for four of the five.
    // `dom` does not: it is the one row whose name is a word about the model
    // rather than a word about the sound, and the column is asking what the
    // band is ON -- which is what the control under it then answers with Both,
    // Mid or Side.
    rowName(row) {return row == 'dom' ? 'on' : row},


    // Bound on the label AND the cell from one place: a row name that drifts
    // off the row it names is worse than no row names at all
    rowStyle(row) {return {height: `${ROW_H[row] ?? 27}px`}},


    onPreset(name) {
      this.picked = PICK        // a preset is a starting point, not a state
      if (name == PICK) return

      this.applyEQ(this.eqOver(PRESETS[name]), `EQ preset ${name}`)
    },


    async onSave(dest) {
      this.browsing = null

      try {
        const uri = await saveMediaTo(
          {type: this.comp.type, inputs: this.comp.inputs}, dest)
        this.$root.message(`Saved ${baseName(parse(uri).path)}`)

      } catch (e) {
        this.$root.message(`Could not save: ${e.message}`)
      }
    },


    onPick(files) {
      this.browsing = null
      this.loadEQ(files?.[0]?.uri)
    },
  },
}
</script>


<template lang="pug">
.eq-panel
  //- Open and Save first, as on every panel toolbar (see ui/PanelFile.vue).
  //- There is nothing to undo here: an EQ band is a port, so moving one is an
  //- ordinary edit on the project's own stack.
  .eq-tools.panel-bar
    PanelFile(openTitle="Load EQ settings", saveTitle="Save EQ settings",
      @open="browsing = 'open'", @save="browsing = 'save'")

    .pb-rule

    Select.eq-presets(:modelValue="picked", :choices="presets",
      @change="onPreset")

  PanelView.eq-view(name="curve")

  .eq-lower
    .eq-rows
      .eq-rowname(v-for="row of rows", :style="rowStyle(row)")
        | {{rowName(row)}}

    .eq-bands
      .eq-band(v-for="i of bands")
        PanelCtrl.eq-cell(v-for="row of rows", :key="row",
          :class="`eq-${row}`", :port="`${row}${i}`", :style="rowStyle(row)")

    //- Two groups, not one row of four: `basis` sits UNDER the knobs, as it
    //- does on the face
    .eq-globals
      PanelCtrls.eq-knobs(:only="['trim', 'mix', 'shift']")
      PanelCtrls.eq-basis(:only="['basis']")

  MediaGallery(v-if="browsing", :mode="browsing", place="eq",
    :name="comp.name || 'EQ'", @pick="onPick", @save="onSave",
    @close="browsing = null")
</template>


<style lang="stylus">
.eq-panel
  display flex
  flex 1
  flex-direction column
  min-height 0
  min-width 0
  // NOT a scroll container: the host is (see PanelSlot, PanelStack)
  overflow hidden

  // Above the curve, as the Convolution Reverb panel puts its loader
  // Its own layout; the buttons on it are the bar's (see `.panel-bar`)
  .eq-tools
    gap 8px
    padding 6px 10px
    border-bottom 1px solid #333

  .eq-presets
    flex none
    width 170px

  // A floor under the curve, as every other panel gives its view: the row below
  // does not shrink, and `flex 1` against it took the graph to nothing
  .eq-view
    flex 1 0 80px
    min-height 80px

  .eq-lower
    flex none
    display flex
    align-items stretch
    gap 10px
    padding 6px 10px
    background #141414
    border-top 1px solid #333

  // What each row of the columns IS.  Only here: on the face there is no room,
  // and the formats say it well enough there (Hz, a bare number, dB).
  .eq-rowname
    display flex
    align-items center
    justify-content flex-end
    color #777
    font-size 10px
    text-transform capitalize

  // The gap ROW_H is spread by: enough that a column reads as five rows, and
  // matched by `.eq-band` below so a row name stays level with its row
  .eq-rows
    flex none
    display flex
    flex-direction column
    gap 9px

  // One column per band, sharing the width evenly -- so a wide panel gives the
  // numbers room rather than leaving a gap at the end
  .eq-bands
    flex 1 1 auto
    min-width 0
    display grid
    grid-auto-flow column
    grid-auto-columns 1fr
    gap 4px

  .eq-band
    display flex
    flex-direction column
    gap 9px
    min-width 0

  // The height is per row and comes from ROW_H, so it is stated once for the
  // cell and its label alike (see rowStyle)
  .eq-cell
    flex none

  // The columns share the width out between them, so a four-band EQ gives each
  // one twice what an eight-band EQ does -- and a filter type is two words
  // however much room it is handed.  Capped at what a control bar gives one
  // (see PanelCtrls) and centred over its column; the numbers keep the full
  // width, which is the row that can actually use it.
  .eq-type, .eq-dom
    width 100%
    max-width 120px
    margin 0 auto

  // Off to the side of the bands, not under them: they belong to the whole EQ
  .eq-globals
    flex none
    display flex
    flex-direction column
    align-items center
    justify-content center
    gap 10px
    padding-left 10px
    border-left 1px solid #333

  .eq-knobs
    gap 12px

    .knob-widget
      width 54px
      height 54px

  // `basis` is two words long -- L/R or M/S -- so it does not need the 120px
  // a filter type does (see PanelCtrls)
  .eq-basis .select-widget
    width 70px
</style>
