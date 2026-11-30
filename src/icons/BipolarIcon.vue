<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
export default {
  name: 'BipolarIcon',
  props: {size: {type: [Number, String], default: 24}}
}
</script>


<template lang="pug">
svg.bipolar-icon(:width="size", :height="size", viewBox="0 0 24 24",
  fill="none", stroke="currentColor", stroke-width="2")
  line(x1="12" y1="3"  x2="12" y2="11")
  line(x1="8"  y1="7"  x2="16" y2="7")
  line(x1="8"  y1="17" x2="16" y2="17")
</template>


<style lang="stylus" scoped>
.bipolar-icon
  display inline-block
  vertical-align middle
</style>
