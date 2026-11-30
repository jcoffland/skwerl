<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>


export default {
  name:  'GridConnection',


  props: {
    con: {type: Object},
    hot: {type: Boolean},   // an endpoint is hovered: show the whole wire
  },


  computed: {
    geom() {
      const {x: x1, y: y1} = this.con.start
      const {x: x2, y: y2} = this.con.end
      const off  = Math.abs(x2 - x1) * 0.4 + 12
      const path = `M ${x1} ${y1} C ${x1 + off} ${y1}, ${x2 - off} ${y2}, ${x2} ${y2}`

      // The mask base rect must cover the whole curve; a fixed origin-centered
      // rect clips wires far from the origin (a dead zone).  Bound it to the
      // wire (control points included) so it works at any world position.
      const pad = 45   // covers the r=40 reveal circles and stroke width
      const xs  = [x1, x2, x1 + off, x2 - off]
      const x   = Math.min(...xs) - pad
      const y   = Math.min(y1, y2) - pad
      return {path, mask: {x, y,
        width:  Math.max(...xs) - Math.min(...xs) + 2 * pad,
        height: Math.abs(y2 - y1) + 2 * pad}}
    }
  },
}
</script>


<template lang="pug">
template(v-if="con.start && con.end")
  defs
    mask(:id="`mask-${con.id}`" maskUnits="userSpaceOnUse")
      //- Base opacity for the middle (e.g., #333 = ~20% visible)
      rect(:x="geom.mask.x", :y="geom.mask.y", :width="geom.mask.width",
        :height="geom.mask.height", fill="#333")

      //- Reveal start and end with absolute circles
      circle(:cx="con.start.x", :cy="con.start.y", r="40",
        fill="url(#con-grad)")
      circle(:cx="con.end.x", :cy="con.end.y", r="40", fill="url(#con-grad)")

  //- A hot wire drops the mask -- the dimmed middle is exactly what hides
  //- where it goes
  path.grid-connection(:d="geom.path", :class="[con.id, {hot}]",
    :mask="hot ? null : `url(#mask-${con.id})`",
    :marker-start="`url(#con-start${hot ? '-hot' : ''})`",
    :marker-end="`url(#con-end${hot ? '-hot' : ''})`")
</template>


<style lang="stylus">
.grid-connection
  fill none
  stroke-width 3
  stroke #4a9eff

  &.hot
    stroke #ffd700
    stroke-width 4
</style>
