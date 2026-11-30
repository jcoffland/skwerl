<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
export default {
  name: 'BPMInIcon',
  props: {size: {type: [Number, String], default: 24}}
}
</script>


<template lang="pug">
svg.bpm-in-icon(:width="size", :height="size", viewBox="0 0 24 24", fill="none",
  stroke="currentColor", stroke-width="1.5", stroke-linecap="round",
  stroke-linejoin="round")
  //- Drum
  path(d="m6 2 6 6")
  path(d="m22 2-6 6")
  ellipse(cx="14", cy="9", rx="8", ry="4")
  path(d="M10 12.5v6.5")
  path(d="M14 13v6.5")
  path(d="M18 12.5v6.5")
  path(d="M6 9v6.5a8 4 0 0 0 16 0V9")

  //- Chevron In
  polyline(points="1 10 3 13 1 16")
</template>


<style lang="stylus" scoped>
.bpm-in-icon
  display inline-block
  vertical-align middle
</style>
