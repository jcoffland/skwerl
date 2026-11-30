<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
export default {
  name: 'Mix4Icon',
  props: {size: {type: [Number, String], default: 58}}
}
</script>


<template lang="pug">
svg.mix4-icon(:width="size", :height="size", viewBox="-6 1 59 59", fill="none",
  stroke="currentColor", stroke-width="1", stroke-linecap="round",
  stroke-linejoin="round")
  //- Vertical Main Header Pipe
  //- Ascends from bottom curve (y=44) to top (y=4), then curves right
  path(d="M28 44 L28 4 Q32 4 44 4")

  //- 4 Horizontal Inputs (Spaced 16px: 4, 20, 36, 52)
  //- Top Input (y=4)
  path(d="M4 4 L28 4")
  //- Mid-Top Input (y=20)
  path(d="M4 20 L28 20")
  //- Mid-Bottom Input (y=36)
  path(d="M4 36 L28 36")
  //- Bottom Input (y=52) curves into the header
  path(d="M4 52 L20 52 Q28 52 28 44")
</template>


<style lang="stylus" scoped>
.mix4-icon
  display inline-block
  vertical-align middle
</style>
