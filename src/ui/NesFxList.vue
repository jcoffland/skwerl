<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import editHost    from './editHost.js'
import NumberField from './NumberField.vue'
import Select      from '../components/Select.vue'
import {plain}     from './banks.js'
import {FX}        from '../algo/nesInst.js'

const NAMES = {
  'arp': 'Arpeggio', 'slide-up': 'Slide up', 'slide-down': 'Slide down',
  'porta': 'Portamento', 'vibrato': 'Vibrato', 'tremolo': 'Tremolo',
  'vol-slide': 'Volume slide', 'fine': 'Fine pitch', 'duty': 'Duty',
  'cut': 'Note cut', 'delay': 'Note delay', 'sweep-up': 'Sweep up',
  'sweep-down': 'Sweep down',
}

// What x and y are, for each effect that has them
const AXES = {
  'arp': ['+x', '+y'], 'vibrato': ['speed', 'depth'],
  'tremolo': ['speed', 'depth'], 'vol-slide': ['up', 'down'],
  'sweep-up': ['period', 'shift'], 'sweep-down': ['period', 'shift'],
  'slide-up': ['speed'], 'slide-down': ['speed'], 'porta': ['speed'],
  'fine': ['pitch'], 'duty': ['duty'], 'cut': ['frames'], 'delay': ['frames'],
}


// A layer's effects: a row each, its values, and a menu of the ones the
// layer's channel can take that it does not have yet.  FamiTracker's letter
// beside each, and its hex, since that is how they are known.  A value drags
// heard and lands as one undo step; every other change is the whole list.
export default {
  name:       'NesFxList',
  components: {NumberField, Select},
  mixins:     [editHost],


  props: {
    compID: {type: String},
    port:   {type: String},
    at:     {type: Array, required: true},     // the list's edit path
    fx:     {type: Array, default: () => []},
    target: {type: String, required: true},
  },


  // The value a drag is at, `{i, key, v}`, until it lands
  data() {return {drag: null}},


  // Not reactive: the value a running drag started from
  created() {this.start = null},


  computed: {
    rows() {
      return this.fx.map((e, i) => ({...e, i, spec: FX[e.type],
        name: NAMES[e.type], axes: AXES[e.type],
        x: this.dragged(i, 'x') ?? e.x, y: this.dragged(i, 'y') ?? e.y}))
    },

    // What the channel takes that the layer does not have yet, under the
    // choice that is no choice, which is what the select shows
    free() {
      return ['', ...Object.keys(FX).filter(t => FX[t].on.includes(this.target)
        && !this.fx.some(e => e.type == t))]
    },

    freeLabels() {
      return Object.fromEntries(this.free.map(t =>
        [t, t ? `${FX[t].ft}xx  ${NAMES[t]}` : 'Add effect']))
    },
  },


  methods: {
    // As FamiTracker writes it: the letter, then xx, or x and y a digit each
    code(r) {
      const v = r.spec.y ? (r.x << 4) | r.y : r.x
      return r.spec.ft + v.toString(16).toUpperCase().padStart(2, '0')
    },


    dragged(i, key) {
      const d = this.drag
      return d?.i == i && d.key == key ? d.v : undefined
    },


    range(spec, key) {return {min: spec[key][0], max: spec[key][1], step: 1}},


    put(list, desc) {
      this.hostEdit([['set', this.at, list]],
        [['set', this.at, plain(this.fx)]], desc)
    },


    add(type) {
      if (!type) return
      const [x, y] = FX[type].start
      this.put([...plain(this.fx), {type, x, ...(FX[type].y ? {y} : {})}],
        `add ${NAMES[type]}`)
    },


    // A drag on a value, heard as it goes
    onInput(i, key, v) {
      this.start ??= this.fx[i][key]
      this.drag = {i, key, v: Math.round(v)}
      this.hostPreview([['set', [...this.at, i, key], this.drag.v]])
    },


    set(i, key, v) {
      const was = this.start ?? this.fx[i][key]
      this.start = this.drag = null
      v = Math.round(v)
      if (v == was) return

      const at = [...this.at, i, key]
      this.hostEdit([['set', at, v]], [['set', at, was]], NAMES[this.fx[i].type])
    },


    remove(i) {
      this.put(plain(this.fx).filter((_, j) => j != i),
        `remove ${NAMES[this.fx[i].type]}`)
    },
  },
}
</script>


<template lang="pug">
.nes-fx
  .nf-row.panel-bar(v-for="r in rows", :key="r.type")
    span.nf-ft {{code(r)}}
    span.nf-name {{r.name}}
    label {{r.axes[0]}}
    NumberField.nf-num(:modelValue="r.x", :spec="range(r.spec, 'x')",
      format="uint", :title="r.axes[0]", @input="onInput(r.i, 'x', $event)",
      @change="set(r.i, 'x', $event)")
    template(v-if="r.spec.y")
      label {{r.axes[1]}}
      NumberField.nf-num(:modelValue="r.y", :spec="range(r.spec, 'y')",
        format="uint", :title="r.axes[1]",
        @input="onInput(r.i, 'y', $event)", @change="set(r.i, 'y', $event)")
    button(title="Take this effect off", @click="remove(r.i)")
      i.fa.fa-trash
  .nf-row.panel-bar(v-if="1 < free.length")
    Select.nf-add(modelValue="", :choices="free", :labels="freeLabels",
      title="Add an effect", @change="add")
</template>


<style lang="stylus">
.nes-fx
  display flex
  flex-direction column
  font-size 11px
  color var(--bar-label)

  .nf-row
    align-items center
    gap 8px
    padding 3px 8px
    border-bottom 1px solid var(--bar-rule)

  .nf-ft
    width 34px
    color var(--bar-ink)
    font-family monospace

  .nf-name
    width 90px
    color var(--bar-ink)

  .nf-num
    width 44px
    height 20px

  .nf-add
    width 150px
    height 22px
</style>
