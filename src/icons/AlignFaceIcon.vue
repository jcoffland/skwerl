<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
export default {
  name: 'AlignFaceIcon',
  props: {size: {type: [Number, String], default: 24}}
}
</script>


<template lang="pug">
svg.align-face-icon(:width="size", :height="size", viewBox="0 0 16 16",
  fill="currentColor")
  path.accent(d="M1 1 L1 3 L2 3 L2 2 L3 2 L3 1Z M4 1 L4 2 L6 2 L6 1Z M7 1 L7 2 L9 2 L9 1Z M10 1 L10 2 L12 2 L12 1Z M13 1 L13 2 L14 2 L14 3 L15 3 L15 1Z M1 4 L1 6 L2 6 L2 4Z M14 4 L14 6 L15 6 L15 4Z M1 7 L1 9 L2 9 L2 7Z M14 7 L14 9 L15 9 L15 7Z M1 10 L1 12 L2 12 L2 10Z M14 10 L14 12 L15 12 L15 10Z M1 13 L1 15 L3 15 L3 14 L2 14 L2 13Z M14 13 L14 14 L13 14 L13 15 L15 15 L15 13Z M4 14 L4 15 L6 15 L6 14Z M7 14 L7 15 L9 15 L9 14Z M10 14 L10 15 L12 15 L12 14Z")
  path(d="M4 4 L12 4 L12 12 L4 12Z")
</template>


<style lang="stylus" scoped>
.align-face-icon
  display inline-block
  vertical-align middle

  .accent
    fill #5ccacb
</style>
