<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
export default {
  name: 'DistributeVIcon',
  props: {size: {type: [Number, String], default: 24}}
}
</script>


<template lang="pug">
svg.distribute-v-icon(:width="size", :height="size", viewBox="0 0 16 16",
  fill="currentColor")
  path(d="M14 16 L6 16 L6 13 L14 13Z")
  path(d="M6 10 L6 6 L12.26 6 L12.26 10Z")
  path.accent(d="M1 3 L1.12 3 L3.88 3 L4 3 L4 1.99 L3.88 1.99 L1.12 1.99 L1 1.99Z")
  path.accent(d="M1 6.99 L1.12 6.99 L3.88 6.99 L4 6.99 L4 6 L3.88 6 L1.12 6 L1 6Z")
  path.accent(d="M1 10 L1.12 10 L3.88 10 L4 10 L4 9.01 L3.88 9.01 L1.12 9.01 L1 9.01Z")
  path.accent(d="M1 14 L1.12 14 L3.88 14 L4 14 L4 13.01 L3.88 13.01 L1.12 13.01 L1 13.01Z")
  path.accent(d="M2 14 L2 9 L3 9 L3 14Z")
  path.accent(d="M2 7 L2 2 L3 2 L3 7Z")
  path(d="M6 3 L6 0 L15 0 L15 3Z")
</template>


<style lang="stylus" scoped>
.distribute-v-icon
  display inline-block
  vertical-align middle

  .accent
    fill #5ccacb
</style>
