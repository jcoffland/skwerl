<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
export default {
  name: 'StereoIcon',
  props: {size: {type: [Number, String], default: 24}}
}
</script>


<template lang="pug">
svg.stereo-icon(:width="size", :height="size", viewBox="0 0 24 24",
  fill="none", stroke="currentColor", stroke-width="2")
  circle(cx="8", cy="12", r="6")
  circle(cx="16", cy="12", r="6")
</template>


<style lang="stylus" scoped>
.stereo-icon
  display inline-block
  vertical-align middle
</style>
