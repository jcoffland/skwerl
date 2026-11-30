<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import NumberField from './NumberField.vue'
import MsgType     from '../engine/MsgType.js'
import {elSpec, elConfig, elPort} from '../components/uiElement.js'
import {curve, valueAt, lo, hi}   from '../engine/portCurve.js'
import {round, restPercent, toPercent, glides} from '../engine/portScale.js'
import {controlLabel}                  from '../engine/MIDIHandler.js'
import {controlLabel as padLabel}      from '../engine/pad.js'
import {armLearn, armedAt, cancelLearn, unmapCtrl} from './ctrlLearn.js'


const clamp01 = p => Math.max(0, Math.min(1, p))


// What a connected signal does here.  The engine decides the same three (see
// BufferEngine.modeOf); these are the words for them.
const MODES = {raw: 'Raw', offset: 'Offset', scale: 'Scale'}


// Everything one control's input can be set to: its value by hand, how far a
// signal wired to it may take it, and what MIDI or gamepad control drives it.
// Opened from the control's own menu (see panels/index.openCtrlPanel).
//
// A PANEL and not a dialog over the graph, because the help panel answers for
// whatever the pointer is over and a dialog is not somewhere it can look.  That
// also leaves it open while the control is worked, which a modal could not.
//
// It sets nothing directly: every row goes through the same `set-value` command
// the control's own gestures use, so an edit made here undoes with the rest.
// What moves under a drag is sent live besides, on the port's own index, so it
// is heard while it moves rather than at the end (see BaseCtrl.sendValue).
export default {
  name:       'CtrlPanel',
  components: {NumberField},


  props: {
    id:   {type: String, default: ''},
    comp: {type: Object, required: true},
    ui:   {type: Object, default: null},
  },


  data() {
    return {
      value:     0,
      modValue:  undefined,   // the depth, -1..1 of travel
      modeValue: undefined,   // ...and which mode applies it
      // What the value was before a drag started moving it: the live mirror
      // below has overwritten the config by the time the edit is committed
      fromValue: undefined,
      fromMod:   undefined,
    }
  },


  watch: {
    // The control and the panel are two views of one port: whatever moves it --
    // the knob, a MIDI mapping, an undo -- moves this too
    cfg: {immediate: true, handler(cfg) {
      this.value     = cfg?.value ?? 0
      this.modValue  = cfg?.mod
      this.modeValue = cfg?.modMode
    }},

    'cfg.value'(value)  {this.value     = value ?? 0},
    'cfg.mod'(mod)      {this.modValue  = mod},
    'cfg.modMode'(mode) {this.modeValue = mode},
  },


  computed: {
    modes()   {return MODES},
    port()    {return elPort(this.ui)},
    cfg()     {return elConfig(this.comp, this.ui)},
    spec()    {return elSpec(this.cfg, this.ui)},
    format()  {return this.spec.format || 'float'},
    label()   {return this.ui.label || this.port},
    subject() {return this.comp.name ?? this.comp.type},
    learning(){return armedAt(this.id, this.port)},
    padStd()  {
      const dev = this.cfg?.pad && this.cfg.pad.id.split('-').slice(0, -2).join('-')
      return this.$root.engine?.padHandler?.std.get(dev) ?? true
    },

    // The depth is a percent of travel in the box, because a bare number in a
    // percent-formatted one parses as itself; the conversion is on the way out.
    //
    // Shown as 0 rather than left blank when there is none: they are the same
    // thing -- a signal that moves it nowhere -- and a blank box beside a mode
    // that says it is modulated is what made the two look different (they were,
    // once: the missing one was a NaN over the whole graph).
    depthSpec()  {return {min: -100, max: 100, step: 1}},
    modPercent() {return Math.round((this.modValue ?? 0) * 100)},

    mode() {
      return this.modeValue ?? (this.modValue == undefined ? 'raw' : 'offset')
    },

    // Where a signal takes this from, and how far, along the travel.  The same
    // answer BufferEngine._span works out, so what is read here is what is
    // heard (see BaseCtrl.modBase, which draws it on the control).
    percent() {return toPercent(this.spec, this.value)},
    restPct() {return restPercent(this.spec)},
    base()    {return this.mode == 'scale' ? this.restPct : this.percent},
    depth()   {
      if (this.mode == 'scale') return this.percent - this.restPct
      return this.mode == 'offset' ? (this.modValue ?? 0) : 0
    },

    // What a full signal is worth, in the port's own units -- the question the
    // mode and the depth raise and neither answers.  Always shown: raw reaches
    // the whole range, and that is as much a part of picking a mode as the
    // other two.  A depth of nothing reaches one value, and says so.
    reach() {
      if (this.mode == 'raw')
        return `${this.fmt(lo(this.spec))} – ${this.fmt(hi(this.spec))}`

      const c = curve(this.spec)
      const d = Math.abs(this.depth)
      const from = this.fmt(valueAt(c, clamp01(this.base - d)))
      const to   = this.fmt(valueAt(c, clamp01(this.base + d)))

      return from == to ? from : `${from} – ${to}`
    },

    // What drives this, from any source -- both where both are mapped, since a
    // port may carry one of each
    ctrlText() {
      if (this.learning) return 'move a control…'

      const out = []
      if (this.cfg?.midi) out.push(controlLabel(this.cfg.midi.id))
      if (this.cfg?.pad)  out.push(padLabel(this.cfg.pad.id, this.padStd))

      return out.join(' · ') || 'none'
    },
  },


  methods: {
    fmt(value) {return this.$fmts[this.format].format(round(this.spec, value))},


    setValue(key, start, end) {
      if (start == end) return
      this.$root.command('set-value',
        {id: this.id, port: this.port, key, start, end})
    },


    sendMsg(index, value) {
      this.$root.engine.sendMsg(MsgType.VALUE, index, value)
    },


    // Live while it is dragged, and mirrored onto the config so the control on
    // the graph moves with it -- the command that makes it an edit lands only
    // when the drag ends
    onValueInput(value) {
      this.fromValue ??= this.cfg.value
      this.value      = value
      this.cfg.value  = value
      this.$root.engine.sendValue(this.cfg._index, value, glides(this.spec))
    },


    onValueChange(value) {
      this.setValue('value', this.fromValue ?? this.cfg.value, value)
      this.fromValue = undefined
      this.value     = value
      this.cfg.value = value
    },


    onModInput(percent) {
      const mod = this.modOf(percent)
      this.fromMod ??= this.cfg.mod
      this.modValue = mod
      this.cfg.mod  = mod
      this.sendMsg(this.cfg._modIndex, mod)
    },


    onModChange(percent) {
      const mod = this.modOf(percent)
      this.setValue('mod', this.fromMod ?? this.cfg.mod, mod)
      this.fromMod  = undefined
      this.modValue = mod
      this.cfg.mod  = mod
    },


    modOf(percent) {
      return Math.max(-1, Math.min(1, Math.round(percent ?? 0) / 100))
    },


    // Offset is the only mode with a depth of its own, and one of nothing is a
    // wire that does nothing -- so picking it with none set opens it full
    onMode(mode) {
      if (mode == this.mode) return
      if (mode == 'offset' && !this.modValue) this.onModChange(100)

      this.setValue('modMode', this.modeValue, mode)
      this.modeValue = mode
    },


    onLearn() {
      if (this.learning) return cancelLearn(this.$root)
      armLearn(this.$root, this.id, this.port, this.cfg)
    },


    onUnmap(src) {unmapCtrl(this.$root, this.id, this.port, this.cfg, src)},
  },
}
</script>


<template lang="pug">
//- Centred rather than pinned to the left: a column of rows against the width
//- of the whole panel reads as unfinished (see panels/ConvolutionReverb.vue)
.ctrl-panel(v-help)
  .cp-rows
    h2.cp-title {{subject}} &middot; {{label}}

    .cp-row
      label Value
      NumberField(:modelValue="value", :spec="spec", :format="format",
        @input="onValueInput", @change="onValueChange")

    .cp-row(v-help="'row.mode'")
      label Modulation
      select.cp-select(:value="mode", @change="onMode($event.target.value)")
        option(v-for="(name, id) in modes", :value="id") {{name}}

    .cp-row(v-if="mode == 'offset'", v-help="'row.depth'")
      label Depth
      NumberField(:modelValue="modPercent", :spec="depthSpec", format="int",
        @input="onModInput", @change="onModChange")
      span.cp-unit %

    .cp-row(v-help="'row.reach'")
      label Reach
      span.cp-read {{reach}}

    .cp-row.cp-midi(v-help="'row.control'")
      label Control
      span.cp-read(:class="{none: !cfg?.midi && !cfg?.pad && !learning}")
        | {{ctrlText}}
      span.cp-btns
        button.cp-btn(@click="onLearn") {{learning ? 'Cancel' : 'Learn'}}
        button.cp-btn(v-if="cfg?.midi", @click="onUnmap('midi')") Clear MIDI
        button.cp-btn(v-if="cfg?.pad", @click="onUnmap('pad')") Clear pad
</template>


<style lang="stylus">
.ctrl-panel
  flex 1
  overflow-y auto
  padding 16px

  .cp-rows
    max-width 420px
    margin 0 auto
    // One grid for the panel, so every label, box and reading lines up in a
    // column -- a row is only the grouping, and places its cells by what they are
    display grid
    grid-template-columns max-content 8em 1fr
    align-items center
    gap 10px

  .cp-title
    grid-column 1 / -1
    margin 0 0 4px
    font-size 15px
    font-weight normal
    color #e0e0e0
    text-transform capitalize

  .cp-row
    display contents

    > label
      grid-column 1
      color #aaa

    .number-field, .cp-select
      grid-column 2
      width 100%

    .input, .cp-select
      border 1px solid #3a3a3a
      border-radius 3px

    .cp-select
      background #141414
      color #e0e0e0
      padding 3px

    .cp-unit
      grid-column 3
      color #777

    .cp-read
      grid-column 2 / span 2
      color #5ccacb

      &.none
        color #777

    // ...except beside buttons, which take the column it would have run into
    &.cp-midi .cp-read
      grid-column 2

    .cp-btns
      grid-column 3
      display flex
      gap 6px

    .cp-btn
      padding 4px 10px
      border none
      border-radius 3px
      background #333
      color #ddd
      font-size 13px
      cursor pointer

      &:hover
        background #3d3d3d
</style>
