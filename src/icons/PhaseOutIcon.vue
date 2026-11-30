<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
export default {
  name: 'PhaseOutIcon',
  props: {size: {type: [Number, String], default: 24}}
}
</script>


<template lang="pug">
svg.phase-out-icon(:width="size", :height="size", viewBox="0 0 24 24",
  fill="none", stroke="currentColor", stroke-width="1.5",
  stroke-linecap="round", stroke-linejoin="round")
  //- Phase Symbol
  circle(cx="10", cy="13", r="8")
  path(d="m4.34 7.34 11.32 11.32")

  //- Chevron Out
  polyline(points="21 10 23 13 21 16")
</template>


<style lang="stylus" scoped>
.phase-out-icon
  display inline-block
  vertical-align middle
</style>
