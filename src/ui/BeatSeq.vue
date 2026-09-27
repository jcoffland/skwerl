<script>
import SeqRow          from './SeqRow.vue'
import BeatSeqEditor   from '../components/BeatSeqEditor.vue'
import seqMedia        from './seqMedia.js'
import elBox           from './elBox.js'
import stateSub        from './stateSub.js'
import {barBeats}      from '../engine/transport.js'
import {elValue}       from '../components/uiElement.js'
import {BLANK_SEQ, stepBeats} from '../engine/seqData.js'


// The `beatseq` face element: the pattern on show, with the play head (see
// SeqRow.vue) -- or, given room for it, the editor (see
// components/BeatSeqEditor.vue).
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
  mixins:     [seqMedia, elBox, stateSub],


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    config: {type: Object, default: {}},    // its state port
    ui:     {type: Object, default: {}},
  },


  data() {return {head: -1}},   // where it is playing, in steps (the worker)


  computed: {
    seq() {return elValue(this.comp, this.ui) ?? BLANK_SEQ()},

    // Steps to a beat and to a bar, from the pattern's step size
    perBeat() {return 1 / stepBeats(this.seq)},
    perBar()  {return this.perBeat * barBeats(this.$root.timeSig)},
  },


  methods: {onMessage(msg) {this.head = msg.data}},
}
</script>


<template lang="pug">
.beat-lane.el-stack(title="Click to edit")
  BeatSeqEditor(v-if="roomy", :compID="compID", :port="port", :comp="comp",
    :el="ui", :head="head")

  SeqRow(v-else, :seq="seq", :head="head", :perBeat="perBeat",
    :perBar="perBar")

  MediaGallery(v-if="browsing", :mode="browsing", :place="mediaPlace",
    :name="mediaName", @pick="onPickMedia", @save="onSaveMedia",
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
