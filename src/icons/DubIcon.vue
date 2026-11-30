<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
export default {
  name: 'DubIcon',
  props: {size: {type: [Number, String], default: 24}}
}
</script>

<template lang="pug">
svg.dub-icon(:width="size", :height="size", viewBox="0 0 24 24", fill="none",
  stroke="currentColor", stroke-width="2")

  defs
    mask#mask
      rect(width="100%", height="100%", fill="white")
      line(x1="8" y1="12" x2="16" y2="12" stroke-width="1.5", color="#000")
      line(x1="12" y1="8" x2="12" y2="16" stroke-width="1.5", color="#000")


  circle(cx="12" cy="12" r="9")
  circle(cx="12" cy="12" r="5", fill="currentColor", mask="url(#mask)")
</template>

<style lang="stylus" scoped>
.dub-icon
  display inline-block
  vertical-align middle
</style>
