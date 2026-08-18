<script>
import Dialog from '../components/Dialog.vue'
import Input  from '../components/Input.vue'
import {curve, posOf, valueAt, lo, hi} from '../engine/portCurve.js'
import {round}                        from '../engine/portScale.js'
import {controlLabel}                 from '../engine/MIDIHandler.js'


const clamp01 = p => Math.max(0, Math.min(1, p))


// Everything a control's input can be set to, in one place: the value by
// keyboard, how far modulation may take it, and what MIDI drives it.
// Ctrl-click opens it (see BaseCtrl.startEdit).  It sets nothing itself --
// every row emits, and the control puts it through the same undoable commands
// its gestures do, so what is changed here undoes with the rest.
export default {
  name: 'CtrlDialog',
  components: {Dialog, Input},
  emits: ['value', 'mod', 'learn', 'unmap', 'close'],


  props: {
    label:    {type: String},
    spec:     {type: Object},   // the port, narrowed by the element (elSpec)
    format:   {type: String,  default: 'float'},
    value:    {},
    mod:      {},               // depth, -1..1 of travel; undefined for none
    midi:     {type: Object},   // the mapping's state, or none
    learning: {type: Boolean},  // armed, waiting for a control to move
  },


  computed: {
    // The depth reads as a percent of travel, but a bare number in a
    // percent-formatted box parses as itself (PercentFormat.parse('50') is 50),
    // so the field holds the percent and the conversion happens on the way out.
    modPercent() {
      return this.mod == undefined ? undefined : Math.round(this.mod * 100)
    },


    midiText() {
      if (this.learning) return 'move a control…'
      return this.midi ? controlLabel(this.midi.id) : 'none'
    },


    // What the value may be, which is the question a typed one raises
    range() {
      return `${this.fmt(lo(this.spec))} – ${this.fmt(hi(this.spec))}`
    },


    // Where a full-scale signal takes this input, in the port's own units --
    // what the depth actually buys, which a percent of travel does not say.
    reach() {
      if (!this.mod) return null

      const c   = curve(this.spec)
      const pos = posOf(c, this.value)
      const at  = d => this.fmt(valueAt(c, clamp01(pos + d)))
      const d   = Math.abs(this.mod)

      return `${at(-d)} – ${at(d)}`
    },
  },


  mounted() {
    this.$refs.dialog.open().then(() => this.$emit('close'))
    this.$nextTick(() => this.$refs.value?.focus())
  },


  methods: {
    fmt(value) {return this.$fmts[this.format].format(round(this.spec, value))},
    close() {this.$refs.dialog.close()},


    onValue(v) {if (v != undefined) this.$emit('value', v)},


    // Blank clears the depth, the way shift-double-click does
    onMod(v) {
      this.$emit('mod', v == undefined ? undefined
        : Math.max(-1, Math.min(1, Math.round(v) / 100)))
    },
  },
}
</script>


<template lang="pug">
Dialog.ctrl-dialog(ref="dialog", icon="sliders", :title="label")
  .cd-row
    label Value
    Input(ref="value", :modelValue="value", :format="format",
      @change="onValue", @keyup.enter="close")
    span.cd-hint {{range}}

  .cd-row
    label Modulation
    Input(:modelValue="modPercent", format="int", placeholder="off",
      @change="onMod", @keyup.enter="close")
    span.cd-hint %
    button.cancel-button(:disabled="mod == undefined",
      @click="$emit('mod', undefined)") Clear

  .cd-row(v-if="reach")
    label Reach
    span.cd-read {{reach}}

  .cd-row
    label MIDI
    span.cd-read(:class="{none: !midi && !learning}") {{midiText}}
    button.cancel-button(v-if="midi || learning", @click="$emit('unmap')")
      | {{learning ? 'Cancel' : 'Clear'}}
    button.cancel-button(v-else, @click="$emit('learn')") Learn
</template>


<style lang="stylus">
.ctrl-dialog
  max-width 380px

  .dialog-header h2
    text-transform capitalize

  .cd-row
    display flex
    align-items center
    gap 10px
    margin-bottom 10px

    &:last-child
      margin-bottom 0

    > label
      width 6.5em
      color #aaa

    .input
      width 7em
      border 1px solid #3a3a3a
      border-radius 3px

    .cd-hint
      color #777

    .cd-read
      flex 1
      color #5ccacb

      &.none
        color #777

    button
      margin-left auto
      padding 4px 10px
      border none
      border-radius 3px
      font-size 13px
      cursor pointer

      &:disabled
        opacity 0.4
        cursor default
</style>
