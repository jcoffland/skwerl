<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
export default {
  name: 'RecordIcon',
  props: {size: {type: [Number, String], default: 24}}
}
</script>

<template lang="pug">
svg.record-icon(:width="size", :height="size", viewBox="0 0 24 24",
  fill="none", stroke="currentColor", stroke-width="2")
  circle(cx="12" cy="12" r="9")
  circle(cx="12" cy="12" r="5" fill="currentColor")
</template>

<style lang="stylus" scoped>
.record-icon
  display inline-block
  vertical-align middle
</style>
