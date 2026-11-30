<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
export default {
  name: 'AlignLeftIcon',
  props: {size: {type: [Number, String], default: 24}}
}
</script>


<template lang="pug">
svg.align-left-icon(:width="size", :height="size", viewBox="0 0 16 16",
  fill="currentColor")
  path.accent(d="M2 0 L1 0 L1 16 L2 16Z")
  path(d="M12 2 L3 2 L3 5 L12 5Z")
  path(d="M10 6 L3 6 L3 9 L10 9Z")
  path(d="M11 10 L3 10 L3 13 L11 13Z")
</template>


<style lang="stylus" scoped>
.align-left-icon
  display inline-block
  vertical-align middle

  .accent
    fill #5ccacb
</style>
