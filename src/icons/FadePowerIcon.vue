<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
// An equal-power fade: FadeLinear's shape with its sides bowed out, which is
// what holds the level up through the middle of the travel.
export default {
  name: 'FadePowerIcon',
  props: {size: {type: [Number, String], default: 24}}
}
</script>


<template lang="pug">
svg.fade-power-icon(:width="size", :height="size", viewBox="0 0 24 24",
  fill="none", stroke="currentColor", stroke-width="2",
  stroke-linecap="round", stroke-linejoin="round")
  path(d="M3 19 C7 2 17 2 21 19")
</template>


<style lang="stylus" scoped>
.fade-power-icon
  display inline-block
  vertical-align middle
</style>
