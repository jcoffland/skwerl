<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
export default {
  name: 'AlignRightIcon',
  props: {size: {type: [Number, String], default: 24}}
}
</script>


<template lang="pug">
svg.align-right-icon(:width="size", :height="size", viewBox="0 0 16 16",
  fill="currentColor")
  path.accent(d="M14 0 L15 0 L15 16 L14 16Z")
  path(d="M4 2 L13 2 L13 5 L4 5Z")
  path(d="M6 6 L13 6 L13 9 L6 9Z")
  path(d="M5 10 L13 10 L13 13 L5 13Z")
</template>


<style lang="stylus" scoped>
.align-right-icon
  display inline-block
  vertical-align middle

  .accent
    fill #5ccacb
</style>
