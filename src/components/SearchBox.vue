<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
// A search field and the button that empties it, which is only active while
// there is something to empty.  The host's class styles the BOX -- border,
// background, size -- and the field inside takes the look it is given.
export default {
  name:  'SearchBox',
  props: {
    modelValue:  {type: String, default: ''},
    placeholder: {type: String, default: ''},
  },
  emits: ['update:modelValue'],
}
</script>


<template lang="pug">
.search-box
  input(:value="modelValue", :placeholder="placeholder", spellcheck="false",
    @input="$emit('update:modelValue', $event.target.value)")
  button.search-clear(:disabled="!modelValue", title="Clear the search",
    @click="$emit('update:modelValue', '')")
    .fa.fa-times
</template>


<style lang="stylus">
.search-box
  display flex
  align-items center

  // The field's own ring, drawn round the button too: the box is the field
  &:focus-within
    outline auto

  input
    flex 1
    min-width 0
    padding 0
    background transparent
    border none
    outline none
    color inherit
    font inherit

  .search-clear
    flex none
    padding 0 0 0 4px
    background none
    border none
    color #888
    font-size inherit
    cursor pointer

    &:hover:enabled
      color #fff

    &:disabled
      opacity 0.3
      cursor default
</style>
