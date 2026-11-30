<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
export default {
  name: 'DistributeHIcon',
  props: {size: {type: [Number, String], default: 24}}
}
</script>


<template lang="pug">
svg.distribute-h-icon(:width="size", :height="size", viewBox="0 0 16 16",
  fill="currentColor")
  path(d="M0 14 L0 6 L3 6 L3 14Z")
  path(d="M6 6 L10 6 L10 12.26 L6 12.26Z")
  path.accent(d="M13 1 L13 1.12 L13 3.88 L13 4 L14.01 4 L14.01 3.88 L14.01 1.12 L14.01 1Z")
  path.accent(d="M9.01 1 L9.01 1.12 L9.01 3.88 L9.01 4 L10 4 L10 3.88 L10 1.12 L10 1Z")
  path.accent(d="M6 1 L6 1.12 L6 3.88 L6 4 L6.99 4 L6.99 3.88 L6.99 1.12 L6.99 1Z")
  path.accent(d="M2 1 L2 1.12 L2 3.88 L2 4 L2.99 4 L2.99 3.88 L2.99 1.12 L2.99 1Z")
  path.accent(d="M2 2 L7 2 L7 3 L2 3Z")
  path.accent(d="M9 2 L14 2 L14 3 L9 3Z")
  path(d="M13 6 L16 6 L16 15 L13 15Z")
</template>


<style lang="stylus" scoped>
.distribute-h-icon
  display inline-block
  vertical-align middle

  .accent
    fill #5ccacb
</style>
