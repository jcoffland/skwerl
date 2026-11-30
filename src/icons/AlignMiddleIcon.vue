<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
export default {
  name: 'AlignMiddleIcon',
  props: {size: {type: [Number, String], default: 24}}
}
</script>


<template lang="pug">
svg.align-middle-icon(:width="size", :height="size", viewBox="0 0 16 16",
  fill="currentColor")
  path.accent(d="M16 9 L16 8 L0 8 L0 9Z")
  path(d="M6 2 L3 2 L3 7 L6 7Z M10 4 L7 4 L7 7 L10 7Z M14 2 L11 2 L11 7 L14 7Z M6 15 L3 15 L3 10 L6 10Z M10 13 L7 13 L7 10 L10 10Z M14 15 L11 15 L11 10 L14 10Z")
</template>


<style lang="stylus" scoped>
.align-middle-icon
  display inline-block
  vertical-align middle

  .accent
    fill #5ccacb
</style>
