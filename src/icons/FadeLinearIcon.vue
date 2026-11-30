<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
// A linear fade, drawn across the travel and back: straight sides, meeting at a
// point.  FadePower is the same shape bowed -- see audio/Crossfader.js, whose
// button shows whichever law is in force.
export default {
  name: 'FadeLinearIcon',
  props: {size: {type: [Number, String], default: 24}}
}
</script>


<template lang="pug">
svg.fade-linear-icon(:width="size", :height="size", viewBox="0 0 24 24",
  fill="none", stroke="currentColor", stroke-width="2",
  stroke-linecap="round", stroke-linejoin="round")
  path(d="M3 19 L12 5 L21 19")
</template>


<style lang="stylus" scoped>
.fade-linear-icon
  display inline-block
  vertical-align middle
</style>
