<script>
import panelHost    from '../panelHost.js'
import PanelView    from '../PanelView.vue'
import PanelCtrl    from '../PanelCtrl.vue'
import PanelCtrls   from '../PanelCtrls.vue'
import Select       from '../../components/Select.vue'
import MediaGallery from '../../components/MediaGallery.vue'
import eqApply      from '../eqApply.js'
import PRESETS, {FLAT} from '../../engine/eqPresets.js'
import {BANDS}      from '../../algo/eqBands.js'
import {saveMedia}  from '../../engine/mediaSave.js'
import {parse, baseName} from '../../engine/MediaRegistry.js'

const PICK = '—'          // the dropdown's resting label: nothing picked


// An EQ at panel size: a toolbar, the curve across the whole panel, the eight
// columns under it, and the three globals off to the side of them.
//
// This file exists for the columns.  The generic panel is the clicked view over
// a bar of every control (see PanelStack), and every control here is 32 of them
// -- which wraps into four rows of numbers with nothing to say which band any of
// them belongs to.  A column per band is the arrangement the component's face
// already has, and at panel size there is room to label the rows as well.
//
// The controls are the face's own -- same widget, same format, same band color
// (see PanelCtrl) -- so nothing about a band is stated twice.
//
// Settings live in PORT VALUES, not in `config.data`, so the presets and the
// save/load here go through `set-value` rather than through any of the media
// mixins (see engine/eqFile.js).
export default {
  name:       'EQPanel',
  components: {PanelView, PanelCtrl, PanelCtrls, Select, MediaGallery},
  mixins:     [panelHost, eqApply],
  panelIcon:  'fa-sliders',


  data() {return {browsing: false, picked: PICK}},


  computed: {
    bands()   {return [...Array(BANDS).keys()]},
    rows()    {return ['type', 'freq', 'res', 'gain']},
    presets() {return [PICK, ...Object.keys(PRESETS)]},
  },


  methods: {
    onPreset(name) {
      this.picked = PICK        // a preset is a starting point, not a state
      if (name == PICK) return

      this.applyEQ(this.eqOver(PRESETS[name]), `EQ preset ${name}`)
    },


    async save() {
      const name = await this.$root.prompt(
        {title: 'Save EQ Settings', value: this.comp.name || 'EQ'})
      if (!name) return

      try {
        const uri = await saveMedia(
          {type: 'EQ', inputs: this.comp.inputs}, name)
        if (uri) this.$root.message(`Saved ${baseName(parse(uri).path)}`)

      } catch (e) {
        this.$root.message(`Could not save: ${e.message}`)
      }
    },


    onPick(files) {
      this.browsing = false
      this.loadEQ(files?.[0]?.uri)
    },
  },
}
</script>


<template lang="pug">
.eq-panel
  .eq-tools
    Select.eq-presets(:modelValue="picked", :choices="presets",
      @change="onPreset")

    .eq-spacer

    button.eq-btn(title="Load EQ settings", @click="browsing = true")
      i.fa.fa-folder-open
    button.eq-btn(title="Save EQ settings", @click="save")
      i.fa.fa-floppy-o

  PanelView.eq-view(name="curve")

  .eq-lower
    .eq-rows
      .eq-rowname(v-for="row of rows") {{row}}

    .eq-bands
      .eq-band(v-for="i of bands")
        PanelCtrl.eq-cell(v-for="row of rows", :key="row", :port="`${row}${i}`")

    PanelCtrls.eq-globals(:only="['trim', 'mix', 'shift']")

  MediaGallery(v-if="browsing", kind="eq", title="Load EQ Settings",
    @pick="onPick", @close="browsing = false")
</template>


<style lang="stylus">
.eq-panel
  display flex
  flex 1
  flex-direction column
  min-height 0
  min-width 0
  overflow-y auto

  // Above the curve, as the Convolution Reverb panel puts its loader
  .eq-tools
    flex none
    display flex
    align-items center
    gap 8px
    padding 6px 10px
    background #111
    border-bottom 1px solid #333

  .eq-spacer
    flex 1 1 auto

  .eq-presets
    flex none
    width 170px

  .eq-btn
    flex none
    background #2e2e2e
    color #ccc
    border 1px solid #444
    border-radius 3px
    padding 3px 10px
    font-size 13px
    cursor pointer

    &:hover
      background #3a3a3a

  // A floor under the curve, as every other panel gives its view: the row below
  // does not shrink, and `flex 1` against it took the graph to nothing
  .eq-view
    flex 1 0 200px
    min-height 200px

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
    height 26px
    display flex
    align-items center
    justify-content flex-end
    color #777
    font-size 10px
    text-transform capitalize

  .eq-rows
    flex none
    display flex
    flex-direction column
    gap 2px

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
    gap 2px
    min-width 0

  .eq-cell
    height 26px

  // Off to the side of the bands, not under them: they belong to the whole EQ
  .eq-globals
    flex none
    display flex
    align-items center
    gap 12px
    padding-left 10px
    border-left 1px solid #333

    .knob-widget
      width 54px
      height 54px
</style>
