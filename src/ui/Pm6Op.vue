<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Pm6Num from './Pm6Num.vue'
import Pm6Eg  from './Pm6Eg.vue'
import {freqText, levelDb, dbText} from './pm6Units.js'


// One operator as a strip: what it is in the algorithm, what it plays, how
// loud, and its EG drawn as it plays.  A press anywhere selects it, which is
// what the row of its rarer settings follows (see Pm6Preset.vue).  Changes go
// up as `preview` and `edit` with paths in the operator.
export default {
  name:       'Pm6Op',
  components: {Pm6Num, Pm6Eg},
  emits:      ['preview', 'edit', 'select'],

  props: {
    op:       {type: Object, required: true},
    index:    {type: Number, required: true},
    carrier:  {type: Boolean, default: false},
    selected: {type: Boolean, default: false},
    editable: {type: Boolean, default: false},
    hue:      {type: String, default: '#9cf'},
  },


  computed: {
    freq()  {return freqText(this.op)},
    level() {return dbText(levelDb(this.op.level))},
  },


  methods: {
    num(path) {
      return {
        preview: value => this.$emit('preview', {path, value}),
        commit:  (value, start) => this.$emit('edit', {path, value, start}),
      }
    },


    eg(name, e) {this.$emit(name, {...e, path: ['eg', ...e.path]})},
  },
}
</script>


<template lang="pug">
.pm6-op(:class="{carrier, selected}", @pointerdown="$emit('select')")
  .po-head
    span.po-n OP{{index + 1}}
    span.po-role {{carrier ? 'carrier' : 'mod'}}
  Pm6Num.po-freq(:value="op.coarse", :max="31", :label="freq",
    :editable="editable", v-on="num(['coarse'])")
  Pm6Num.po-level(:value="op.level", :label="level", bar,
    :editable="editable", v-on="num(['level'])")
  Pm6Eg(:eg="op.eg", :rateScale="op.rateScale", :editable="editable",
    :hue="hue", @preview="eg('preview', $event)", @edit="eg('edit', $event)")
</template>


<style lang="stylus">
.pm6-op
  display flex
  flex-direction column
  gap 3px
  min-width 0
  padding 4px
  background #0e1216
  border 1px solid #1c252c
  border-radius 3px

  &.selected
    border-color #468

  .po-head
    display flex
    justify-content space-between
    font-size 10px
    color #678

  .po-n
    color #9cf

  &.carrier .po-n
    padding 0 3px
    color #000
    background #9cf
    border-radius 2px

  .po-freq
    font-size 12px
    text-align left

  .po-level
    width 100%
</style>
