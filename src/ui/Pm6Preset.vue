<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Pm6Algo from './Pm6Algo.vue'
import Pm6Eg   from './Pm6Eg.vue'
import Pm6Num  from './Pm6Num.vue'
import Pm6Op   from './Pm6Op.vue'
import {CURVES, WAVES} from '../algo/SyxFile.js'
import {isCarrier} from '../algo/dx7.js'
import {lfoHz, lfoDelay, depthPct, pmsCents, detuneCents, timeText, noteName}
  from './pm6Units.js'

// What an edit is called on the undo list, from its path: ['ops', 2, 'eg',
// 'rates', 0] is "OP3 eg rates 1"
const descOf = path => path.map((k, i) => path[0] == 'ops' && i == 1 ?
  null : typeof k == 'number' ? k + 1 : k).filter(k => k != null)
  .join(' ').replace(/^ops/, `OP${path[1] + 1}`)


// One DX7 preset laid out to be read: its algorithm on the left, with
// feedback, transpose and key sync, and the six operators as strips, each with
// its EG drawn as it plays.  Beneath them a row of the selected operator's
// rarer settings, and a row of the LFO and the pitch EG.  Values are shown in
// units -- dB, ms, Hz, cents, ratios -- from the engine's own arithmetic (see
// pm6Units.js), the DX7's 0-99 on hover.
//
// Read-only, or `editable`, when every value drags and every EG corner moves.
// It holds nothing of the preset: a change is `preview` while a drag is on its
// way and `edit` when it lands, each with the field's PATH in the preset;
// `edit` carries the value it started from, which is the whole of what an
// undo needs (see components/Pm6Editor.vue).
export default {
  name:       'Pm6Preset',
  components: {Pm6Algo, Pm6Eg, Pm6Num, Pm6Op},
  emits:      ['preview', 'edit'],

  props: {
    preset:   {type: Object, required: true},
    editable: {type: Boolean, default: false},
    hue:      {type: String, default: '#9cf'},
  },


  data() {return {sel: 0}},


  computed: {
    curves() {return CURVES},
    waves()  {return WAVES},
    op()     {return this.preset.ops[this.sel]},
    lfo()    {return this.preset.lfo},

    hz()    {return `${lfoHz(this.lfo.speed).toFixed(2)}Hz`},
    delay() {return timeText(lfoDelay(this.lfo.delay))},
  },


  methods: {
    carrier(i) {return isCarrier(this.preset.algorithm, i)},
    pct(v)     {return `${depthPct(v).toFixed(0)}%`},
    cents(v)   {return `${Math.round(v)}c`},
    semis(v)   {return `${0 < v ? '+' : ''}${v}st`},
    note(v)    {return noteName(v)},
    detune(o)  {return this.cents(detuneCents(o))},
    pms(v)     {return `±${Math.round(pmsCents(v))}c`},


    // The listeners for one field, by its path in the preset
    num(path) {
      return {
        preview: value => this.$emit('preview', {path, value}),
        commit:  (value, start) => this.$emit('edit',
          {path, value, start, desc: descOf(path)}),
      }
    },


    // ...and a change from a part that speaks in paths of its own
    within(name, at, e) {
      const path = [...at, ...e.path]
      this.$emit(name, {...e, path, desc: descOf(path)})
    },


    set(path, value) {
      const start = path.reduce((o, k) => o[k], this.preset)
      if (value !== start)
        this.$emit('edit', {path, value, start, desc: descOf(path)})
    },


    setCurve(side, v) {this.set(['ops', this.sel, 'scale', side, 'curve'], v)},
  },
}
</script>


<template lang="pug">
.pm6-preset
  .pp-global
    .pp-name
      input(v-if="editable", :value="preset.name", maxlength="10",
        @change="set(['name'], $event.target.value)")
      span(v-else) {{preset.name || '—'}}
    .pp-algo
      Pm6Algo(:algorithm="preset.algorithm", :hue="hue")
      .pp-rows
        span.pp-k algorithm
        Pm6Num(:value="preset.algorithm", :min="1", :max="32",
          :editable="editable", v-on="num(['algorithm'])")
        span.pp-k feedback
        Pm6Num(:value="preset.feedback", :max="7", bar, :editable="editable",
          v-on="num(['feedback'])")
        span.pp-k transpose
        Pm6Num(:value="preset.transpose", :min="-24", :max="24",
          :label="semis(preset.transpose)", :editable="editable",
          v-on="num(['transpose'])")
        span.pp-k key sync
        button.pp-tog(:class="{on: preset.keySync}", :disabled="!editable",
          title="Oscillators restart on every key",
          @click="set(['keySync'], !preset.keySync)")
          | {{preset.keySync ? 'on' : 'off'}}
    //- Whatever the host puts beside the preset: the panel's knobs
    slot

  .pp-ops
    .pp-strips
      Pm6Op(v-for="(o, i) of preset.ops", :key="i", :op="o", :index="i",
        :carrier="carrier(i)", :selected="sel == i", :editable="editable",
        :hue="hue", @select="sel = i",
        @preview="within('preview', ['ops', i], $event)",
        @edit="within('edit', ['ops', i], $event)")

    //- The selected operator's rarer settings
    .pp-detail
      span.pp-title OP{{sel + 1}}
      button.pp-tog(:class="{on: op.fixed}", :disabled="!editable",
        title="Fixed frequency, else a ratio to the key",
        @click="set(['ops', sel, 'fixed'], !op.fixed)")
        | {{op.fixed ? 'fixed' : 'ratio'}}
      span.pp-k coarse
      Pm6Num(:value="op.coarse", :max="31", :editable="editable",
        v-on="num(['ops', sel, 'coarse'])")
      span.pp-k fine
      Pm6Num(:value="op.fine", :editable="editable",
        v-on="num(['ops', sel, 'fine'])")
      span.pp-k detune
      Pm6Num(:value="op.detune", :min="-7", :max="7", :label="detune(op)",
        :editable="editable", v-on="num(['ops', sel, 'detune'])")
      span.pp-k velocity
      Pm6Num(:value="op.velSens", :max="7", bar, :editable="editable",
        v-on="num(['ops', sel, 'velSens'])")
      span.pp-k amp mod
      Pm6Num(:value="op.ampSens", :max="3", bar, :editable="editable",
        v-on="num(['ops', sel, 'ampSens'])")
      span.pp-k rate scale
      Pm6Num(:value="op.rateScale", :max="7", bar, :editable="editable",
        v-on="num(['ops', sel, 'rateScale'])")
      span.pp-k key scale
      Pm6Num(:value="op.scale.left.depth", :editable="editable",
        v-on="num(['ops', sel, 'scale', 'left', 'depth'])")
      select.pp-sel(:value="op.scale.left.curve", :disabled="!editable",
        @change="setCurve('left', $event.target.value)")
        option(v-for="c of curves", :key="c", :value="c") {{c}}
      Pm6Num(:value="op.scale.break", :label="note(op.scale.break)",
        :editable="editable", v-on="num(['ops', sel, 'scale', 'break'])")
      select.pp-sel(:value="op.scale.right.curve", :disabled="!editable",
        @change="setCurve('right', $event.target.value)")
        option(v-for="c of curves", :key="c", :value="c") {{c}}
      Pm6Num(:value="op.scale.right.depth", :editable="editable",
        v-on="num(['ops', sel, 'scale', 'right', 'depth'])")

    //- The LFO, and the pitch EG drawn
    .pp-detail
      span.pp-title LFO
      select.pp-sel(:value="lfo.wave", :disabled="!editable",
        @change="set(['lfo', 'wave'], $event.target.value)")
        option(v-for="w of waves", :key="w", :value="w") {{w}}
      span.pp-k rate
      Pm6Num(:value="lfo.speed", :label="hz", :editable="editable",
        v-on="num(['lfo', 'speed'])")
      span.pp-k delay
      Pm6Num(:value="lfo.delay", :label="delay", :editable="editable",
        v-on="num(['lfo', 'delay'])")
      span.pp-k pitch
      Pm6Num(:value="lfo.pmd", :label="pct(lfo.pmd)", bar,
        :editable="editable", v-on="num(['lfo', 'pmd'])")
      span.pp-k amp
      Pm6Num(:value="lfo.amd", :label="pct(lfo.amd)", bar,
        :editable="editable", v-on="num(['lfo', 'amd'])")
      span.pp-k range
      Pm6Num(:value="lfo.pms", :max="7", :label="pms(lfo.pms)",
        :editable="editable", v-on="num(['lfo', 'pms'])")
      button.pp-tog(:class="{on: lfo.sync}", :disabled="!editable",
        title="A key restarts the LFO",
        @click="set(['lfo', 'sync'], !lfo.sync)") sync
      span.pp-title.pp-gap pitch EG
      Pm6Eg.pp-peg(:eg="preset.pitchEG", pitch, :editable="editable",
        :hue="hue", @preview="within('preview', ['pitchEG'], $event)",
        @edit="within('edit', ['pitchEG'], $event)")
</template>


<style lang="stylus">
.pm6-preset
  display flex
  gap 8px
  padding 6px 8px
  color #9ab
  font-size 10px

  .pp-global
    flex none
    width 160px
    display flex
    flex-direction column
    gap 4px

  .pp-name
    font-size 14px
    font-family monospace
    color #def

    input
      width 110px
      font inherit
      color inherit
      background #000
      border 1px solid #345

  .pp-algo
    display flex
    flex-direction column
    gap 6px

  .pp-rows
    display grid
    grid-template-columns auto 1fr
    gap 2px 6px
    align-items center

  .pp-k
    color #678

  .pp-title
    margin-top 2px
    color #9cf

  .pp-tog
    justify-self start
    padding 0 5px
    font-size 10px
    background #1a1a1a
    color #678
    border 1px solid #333
    border-radius 2px

    &.on
      color #9cf
      border-color #468

  .pp-sel
    font-size 10px
    background #111
    color #cde
    border 1px solid #333

  .pp-ops
    flex 1
    min-width 0
    display flex
    flex-direction column
    gap 6px

  .pp-strips
    display grid
    grid-template-columns repeat(6, minmax(80px, 1fr))
    gap 4px

  .pp-detail
    display flex
    flex-wrap wrap
    align-items center
    gap 4px 6px

  .pp-gap
    margin-left 8px

  .pp-peg
    width 120px
</style>
