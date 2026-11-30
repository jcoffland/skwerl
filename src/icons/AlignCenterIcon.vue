<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
export default {
  name: 'AlignCenterIcon',
  props: {size: {type: [Number, String], default: 24}}
}
</script>


<template lang="pug">
svg.align-center-icon(:width="size", :height="size", viewBox="0 0 16 16",
  fill="currentColor")
  path.accent(d="M9 0 L8.5 0 L8 0 L8 16 L9 16Z")
  path(d="M2 10 L2 13 L7 13 L7 10Z M4 6 L4 9 L7 9 L7 6Z M2 2 L2 5 L7 5 L7 2Z M15 10 L15 13 L10 13 L10 10Z M13 6 L13 9 L10 9 L10 6Z M15 2 L15 5 L10 5 L10 2Z")
</template>


<style lang="stylus" scoped>
.align-center-icon
  display inline-block
  vertical-align middle

  .accent
    fill #5ccacb
</style>
