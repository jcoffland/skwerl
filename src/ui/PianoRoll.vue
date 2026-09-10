<script>
import PianoRollEditor from '../components/PianoRollEditor.vue'
import elBox    from './elBox.js'
import elemLeaf from './elemLeaf.js'
import rollDraw from './rollDraw.js'
import editHost from './editHost.js'
import {midiPattern} from '../engine/mediaDrop.js'


// The `pianoroll` face element: the pattern fitted to whatever box it is given
// -- and, in a PANEL, the editor instead (see components/PianoRollEditor.vue).
//
// Drawn in a panel or not, rather than big or small (elBox's `roomy`, which is
// how a Beat Seq decides): the editor is the panel's, so a grid cell dragged
// wide stays the picture it was.  The test is exact -- a `panelHost` is
// provided by every panel and by nothing else -- where a size threshold is a
// guess, and it is what makes a COMPOUND work: a compound can have no panel
// file of its own, so its panel is the generic one, and the element it puts in
// it is this (see panels/index.js).
export default {
  name:       'PianoRoll',
  panel:      true,

  // Two toolbar rows and a roll under them: 64px of chrome, and a roll worth
  // looking at is an octave or so of rows under it.  Below this the panel
  // SCROLLS rather than clipping the editor, which is what it did at every
  // height -- the body's child is absolutely placed, so nothing inside can
  // push it taller (see PanelStack.floor).
  panelMin:   180,
  panelIcon:  'fa-music',
  components: {PianoRollEditor},
  mixins:     [elBox, elemLeaf, rollDraw, editHost],
  inject:     {panelHost: {default: null}},


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    config: {type: Object, default: {}},    // state.pattern port
    ui:     {type: Object, default: {}},
    // Declared so the generic element title (see UIView) stays off the root:
    // one native tooltip over the whole canvas can't name what it points at
    title:  {type: String},
  },


  computed: {
    inPanel() {return !!this.panelHost},
  },


  methods: {
    // A MIDI file dropped from the library (see UIView) replaces this bank --
    // a drop has nowhere to offer the import dialog's choices (the editor's)
    async onMediaDrop(uri) {
      try {
        const d    = this.data
        const path = ['data', 'patterns', d.pattern]
        const pat  = await midiPattern(uri)

        this.hostEdit([['set', path, pat]],
          [['set', path, d.patterns[d.pattern]]], 'load MIDI')

      } catch (e) {
        this.$root.message(`Could not load MIDI: ${e.message}`)
      }
    },
  },
}
</script>


<template lang="pug">
.piano-roll.el-stack(:title="inPanel ? null : 'Click to edit'")
  PianoRollEditor(v-if="inPanel", :compID="compID", :port="port", :comp="comp",
    :el="ui", :config="config")
  canvas(v-else, ref="canvas")
</template>


<style lang="stylus">
.piano-roll
  display flex
  flex 1
  min-height 0
  min-width 0
  width 100%
  height 100%
  overflow hidden
  background #1e1e1e

  canvas
    flex 1
    min-height 0
    height 100%
    width 100%
    display block
    cursor pointer                  // it is a preview: click to edit
</style>
