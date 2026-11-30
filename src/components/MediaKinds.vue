<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import {KINDS} from '../engine/MediaRegistry.js'

// The kind filter: one icon per kind, one of them picked or none.  The same
// strip in the left panel and in the gallery, so filtering the library looks
// and works the same wherever it is done.
//
// `kinds` is what may be offered at all -- a place's set (see mediaPlaces.js).
// A strip with one icon is a decoration, so a caller draws it only where there
// is a choice; that is its business, not this one's.
//
// No `v-help` of its own: the ref is derived from the DECLARING component, so
// each host names the section in its own file (see help/vHelp.js).
export default {
  name:  'MediaKinds',
  props: {
    kinds:      {type: Array,  default: null},   // null = every kind there is
    modelValue: {type: String, default: null},
  },

  emits: ['update:modelValue'],


  computed: {
    shown() {
      return (this.kinds ?? Object.keys(KINDS)).filter(k => KINDS[k])
        .map(kind => ({kind, label: KINDS[kind].label, icon: KINDS[kind].icon}))
    },
  },


  methods: {
    // Picking the one already on clears it: the strip is a filter, and there
    // has to be a way back to everything
    toggle(kind) {
      this.$emit('update:modelValue', this.modelValue == kind ? null : kind)
    },
  },
}
</script>


<template lang="pug">
.media-kinds
  .mk-kind(v-for="k in shown", :key="k.kind", :title="k.label",
    :class="{on: modelValue == k.kind}", @click="toggle(k.kind)")
    .fa(:class="k.icon")
</template>


<style lang="stylus">
.media-kinds
  flex-shrink 0
  display flex
  gap 2px

  .mk-kind
    flex 1
    display flex
    align-items center
    justify-content center
    padding 3px 0
    border-radius 3px
    color #777
    cursor pointer

    &:hover
      color #ccc
      background #222

    &.on
      color #000
      background #5ccacb

    // Centred: a dialog gives every icon a right margin (see Dialog.vue)
    .fa
      margin 0
</style>
