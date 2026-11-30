<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
export default {
  name: 'PhaseInIcon',
  props: {size: {type: [Number, String], default: 24}}
}
</script>


<template lang="pug">
svg.phase-in-icon(:width="size", :height="size", viewBox="0 0 24 24",
  fill="none", stroke="currentColor", stroke-width="1.5",
  stroke-linecap="round", stroke-linejoin="round")
  //- Phase Symbol
  circle(cx="14", cy="13", r="8")
  path(d="M8.34 7.34 L19.66 18.66")

  //- Chevron In
  polyline(points="1 10 3 13 1 16")
</template>


<style lang="stylus" scoped>
.phase-in-icon
  display inline-block
  vertical-align middle
</style>
