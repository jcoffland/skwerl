<script>
import SeqRow          from './SeqRow.vue'
import BeatSeqEditor   from '../components/BeatSeqEditor.vue'
import seqMedia        from './seqMedia.js'
import panelView       from './panelView.js'
import {beatsFor}      from '../engine/MusicalTime.js'
import {barBeats}      from '../engine/transport.js'
import {elData}        from '../components/uiElement.js'
import {bankOf, laneCount, seqOf} from '../engine/seqData.js'


// Front-panel adapter for one Beat Seq lane.  Shows the lane's steps as they
// are, on the stack's shared grid (see SeqRow.vue); clicking it opens the whole
// stack in the bottom panel, since a lane is only worth anything against the
// others (see components/BeatSeqEditor.vue).
export default {
  name: 'BeatSeq',
  components: {SeqRow, BeatSeqEditor},
  mixins:     [seqMedia, panelView],
  inheritAttrs: false,                       // two roots; forwarded below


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
    viewLabel() {return this.comp.name || 'Beat Seq'},
    viewIcon()  {return 'fa-th'},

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


  methods: {
    onPlayhead(msg) {this.heads = msg.data},


    // Ctrl is the grid's copy drag; the right button is the component's menu.
    // Neither is ours to eat.
    onDown(e) {
      if (e.button || e.ctrlKey || e.metaKey || !this.compID) return
      e.preventDefault()
      e.stopPropagation()
      this.openView()
    },
  },
}
</script>


<template lang="pug">
.beat-lane(v-bind="$attrs", @pointerdown="onDown", title="Click to edit")
  SeqRow(:seq="seq", :span="span", :head="head", :perBeat="perBeat",
    :perBar="perBar")

  MediaGallery(v-if="browsing", :kind="mediaKind", @pick="onPickMedia",
    @audition="onAuditionMedia", @close="onCloseBrowser")

//- The whole stack, in the bottom panel (see panelView.js)
teleport(v-if="expanded", :to="viewSlot")
  BeatSeqEditor(:compID="compID", :port="port", :comp="comp", :el="ui",
    :lane="index", :heads="heads")
</template>


<style lang="stylus">
.beat-lane
  display flex
  flex 1
  min-height 0
  width 100%
  height 100%
  background #1e1e1e
</style>
