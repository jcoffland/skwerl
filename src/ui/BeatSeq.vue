<script>
import SeqRow          from './SeqRow.vue'
import BeatSeqEditor   from '../components/BeatSeqEditor.vue'
import seqMedia        from './seqMedia.js'
import elBox           from './elBox.js'
import {beatsFor}      from '../engine/MusicalTime.js'
import {barBeats}      from '../engine/transport.js'
import {elData}        from '../components/uiElement.js'
import {bankOf, laneCount, seqOf} from '../engine/seqData.js'


// The `beatseq` face element: one lane of the stack, on the stack's shared grid
// (see SeqRow.vue) -- or, given room for it, the whole stack, since a lane is
// only worth anything against the others (see components/BeatSeqEditor.vue).
//
// One view, two sizes, and no flag saying which: the panel is a big box and a
// grid cell is a small one (see elBox.js).  Which is also what lets a
// compound's face bring the editor with it -- the element is the only thing a
// compound HAS, and it is the same element either way.
export default {
  name:       'BeatSeq',
  panel:      true,
  panelIcon:  'fa-th',
  components: {SeqRow, BeatSeqEditor},
  mixins:     [seqMedia, elBox],


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    config: {type: Object, default: {}},    // state.playhead port
    ui:     {type: Object, default: {}},
  },


  data() {return {heads: null}},   // where every lane is, from the worker


  mounted() {
    if (this.config?._index != undefined)
      this.$root.engine.addMsgListener(this.config._index, this.onPlayhead)
  },


  unmounted() {
    if (this.config?._index != undefined)
      this.$root.engine.removeMsgListener(this.config._index, this.onPlayhead)
  },


  computed: {
    data()  {return elData(this.comp, this.ui)},
    index() {return this.ui.index ?? 0},
    lanes() {return laneCount(this.data)},
    seq()   {return seqOf(this.data, this.index)},


    // The longest lane in the stack: what every lane is drawn over, so a step
    // lands in the same place whatever each lane's own length
    span() {
      return Math.max(1, ...bankOf(this.data).seqs.slice(0, this.lanes)
        .map(s => Math.round(s?.steps) || 1))
    },


    // Steps to a beat and to a bar, from the shared step size
    perBeat() {return 1 / Math.max(1e-6, beatsFor(this.data?.div) ?? 0.25)},
    perBar()  {return this.perBeat * barBeats(this.$root.timeSig)},


    // Where this lane is playing, in its own steps
    head() {
      const at = this.heads?.[this.index]
      return at == undefined ? -1 : at * (Math.round(this.seq.steps) || 1)
    },
  },


  methods: {onPlayhead(msg) {this.heads = msg.data}},
}
</script>


<template lang="pug">
.beat-lane.el-stack(:class="{'bl-big': roomy}", title="Click to edit")
  BeatSeqEditor(v-if="roomy", :compID="compID", :port="port", :comp="comp",
    :el="ui", :lane="index", :heads="heads")

  SeqRow(v-else, :seq="seq", :span="span", :head="head", :perBeat="perBeat",
    :perBar="perBar")

  MediaGallery(v-if="browsing", :kind="mediaKind", @pick="onPickMedia",
    @audition="onAuditionMedia", @close="onCloseBrowser")
</template>


<style lang="stylus">
.beat-lane
  display flex
  flex 1
  min-height 0
  min-width 0
  width 100%
  height 100%
  background #1e1e1e
</style>
