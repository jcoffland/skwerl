<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
export default {
  name: 'AlignBottomIcon',
  props: {size: {type: [Number, String], default: 24}}
}
</script>


<template lang="pug">
svg.align-bottom-icon(:width="size", :height="size", viewBox="0 0 16 16",
  fill="currentColor")
  path.accent(d="M0 14 L0 15 L16 15 L16 14Z")
  path(d="M2 4 L2 13 L5 13 L5 4Z")
  path(d="M6 6 L6 13 L9 13 L9 6Z")
  path(d="M10 5 L10 13 L13 13 L13 5Z")
</template>


<style lang="stylus" scoped>
.align-bottom-icon
  display inline-block
  vertical-align middle

  .accent
    fill #5ccacb
</style>
