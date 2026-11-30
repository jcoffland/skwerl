<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
// A gallery's bar half of viewOrder.js: previews or a list, and what the
// items are ordered by, either way round.  The state is the host's, by
// v-model.
export default {
  name:  'ViewBar',
  emits: ['update:list', 'update:order', 'update:desc'],

  props: {
    list:   {type: Boolean, default: false},
    order:  {type: String, required: true},
    desc:   {type: Boolean, default: false},
    orders: {type: Object, required: true},
  },
}
</script>


<template lang="pug">
.mg-view(v-help="'part.view'")
  .fa.fa-th(:class="{on: !list}", title="Previews",
    @click="$emit('update:list', false)")
  .fa.fa-list(:class="{on: list}", title="List",
    @click="$emit('update:list', true)")

.mg-order(v-help="'part.order'")
  select(:value="order", title="What the items are ordered by",
    @change="$emit('update:order', $event.target.value)")
    option(v-for="(o, key) in orders", :key="key", :value="key") {{o.label}}
  .fa(:class="desc ? 'fa-sort-amount-desc' : 'fa-sort-amount-asc'",
    :title="desc ? 'Descending' : 'Ascending'",
    @click="$emit('update:desc', !desc)")
</template>


<style lang="stylus" scoped>
// Pushes itself and what follows to the right of the bar
.mg-view
  display flex
  gap 8px
  margin-left auto

  .fa
    cursor pointer

    &.on
      color #5ccacb

.mg-order
  display flex
  align-items center
  gap 6px

  select
    background #1a1a1a
    border 1px solid #3a3a3a
    border-radius 3px
    color #ccc
    font-size 11px

  .fa
    cursor pointer

    &:hover
      color #fff
</style>
