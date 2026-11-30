<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
export default {
  name: 'SmoothIcon',
  props: {size: {type: [Number, String], default: 24}}
}
</script>


<template lang="pug">
svg.smooth-icon(:width="size", :height="size", viewBox="0 0 24 24",
  fill="none", stroke="currentColor", stroke-width="2",
  stroke-linecap="round", stroke-linejoin="round")
  path(d="M4 20C12 20 12 4 20 4")
</template>


<style lang="stylus" scoped>
.smooth-icon
  display inline-block
  vertical-align middle
</style>
