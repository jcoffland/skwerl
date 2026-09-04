<script>
import Dialog from '../components/Dialog.vue'
import Input  from '../components/Input.vue'
import {curve, posOf, valueAt, lo, hi} from '../engine/portCurve.js'
import {round}                        from '../engine/portScale.js'
import {controlLabel}                 from '../engine/MIDIHandler.js'


const clamp01 = p => Math.max(0, Math.min(1, p))


// What a connected signal does here.  The engine decides the same three (see
// BufferEngine.modeOf); these are the words for them.
const MODES = {
  raw:    {label: 'Raw',    hint: 'the signal itself, this control ignored'},
  offset: {label: 'Offset', hint: 'moves this control either way by the depth'},
  scale:  {label: 'Scale',  hint: 'this control is what a full signal is worth'},
}


// Everything a control's input can be set to, in one place: the value by
// keyboard, how far modulation may take it, and what MIDI drives it.  The
// control's own menu opens it (see BaseCtrl.startEdit).  It sets nothing
// itself -- every row emits, and the control puts it through the same undoable
// commands its gestures do, so what is changed here undoes with the rest.
export default {
  name: 'CtrlDialog',
  components: {Dialog, Input},
  emits: ['value', 'mod', 'mode', 'learn', 'unmap', 'close'],


  props: {
    label:    {type: String},
    spec:     {type: Object},   // the port, narrowed by the element (elSpec)
    format:   {type: String,  default: 'float'},
    value:    {},
    mod:      {},               // depth, -1..1 of travel; undefined for none
    mode:     {type: String,  default: 'raw'},
    // Where the signal moves this from, and how far, along the travel: worked
    // out by the control, since the drawing on it has to agree (BaseCtrl.modBase)
    base:     {type: Number,  default: 0},
    depth:    {type: Number,  default: 0},
    midi:     {type: Object},   // the mapping's state, or none
    learning: {type: Boolean},  // armed, waiting for a control to move
  },


  computed: {
    modes() {return MODES},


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
    // what the mode and the depth actually buy, which neither says on its own.
    // Raw reaches the whole range, which the row beside the value already says.
    reach() {
      if (this.mode == 'raw' || !this.depth) return null

      const c  = curve(this.spec)
      const at = d => this.fmt(valueAt(c, clamp01(this.base + d)))
      const d  = Math.abs(this.depth)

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
    select.cd-select(:value="mode",
      @change="$emit('mode', $event.target.value)")
      option(v-for="(m, id) in modes", :value="id") {{m.label}}
    span.cd-hint {{modes[mode].hint}}

  .cd-row(v-if="mode == 'offset'")
    label Depth
    Input(:modelValue="modPercent", format="int", placeholder="0",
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

  // One grid for the whole dialog, so every label, box and hint lines up in a
  // column -- a row is only the grouping, and places its cells by what they are
  .dialog-content
    display grid
    grid-template-columns max-content 7em 1fr auto
    align-items center
    gap 10px

  .cd-row
    display contents

    > label
      grid-column 1
      color #aaa

    .input, .cd-select
      grid-column 2
      width 100%
      border 1px solid #3a3a3a
      border-radius 3px

    .cd-select
      background #141414
      color #e0e0e0
      padding 3px

    .cd-hint
      grid-column 3
      color #777
      min-width 0

    .cd-read
      grid-column 2 / span 2
      color #5ccacb

      &.none
        color #777

    button
      grid-column 4
      padding 4px 10px
      border none
      border-radius 3px
      font-size 13px
      cursor pointer

      &:disabled
        opacity 0.4
        cursor default
</style>
