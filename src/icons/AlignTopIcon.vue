<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
export default {
  name: 'AlignTopIcon',
  props: {size: {type: [Number, String], default: 24}}
}
</script>


<template lang="pug">
svg.align-top-icon(:width="size", :height="size", viewBox="0 0 16 16",
  fill="currentColor")
  path.accent(d="M16 2 L16 1 L0 1 L0 2Z")
  path(d="M14 12 L14 3 L11 3 L11 12Z")
  path(d="M10 10 L10 3 L7 3 L7 10Z")
  path(d="M6 11 L6 3 L3 3 L3 11Z")
</template>


<style lang="stylus" scoped>
.align-top-icon
  display inline-block
  vertical-align middle

  .accent
    fill #5ccacb
</style>
