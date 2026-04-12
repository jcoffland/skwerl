<script>


export default {
  name:  'GridConnection',
  props: {con: {type: Object}},


  computed: {
    path() {
      const {x: x1, y: y1} = this.con.start
      const {x: x2, y: y2} = this.con.end
      const off = Math.abs(x2 - x1) * 0.4 + 12

      return `M ${x1} ${y1} C ${x1 + off} ${y1}, ${x2 - off} ${y2}, ${x2} ${y2}`
    }
  },
}
</script>


<template lang="pug">
template(v-if="con.start && con.end")
  defs
    mask(:id="`mask-${con.id}`" maskUnits="userSpaceOnUse")
      //- Base opacity for the middle (e.g., #333 = ~20% visible)
      rect(x="-5000" y="-5000" width="10000" height="10000" fill="#333")

      //- Reveal start and end with absolute circles
      circle(:cx="con.start.x", :cy="con.start.y", r="40",
        fill="url(#con-grad)")
      circle(:cx="con.end.x", :cy="con.end.y", r="40", fill="url(#con-grad)")

  path.grid-connection(:d="path", :class="con.id",
    :mask="`url(#mask-${con.id})`",
    marker-start="url(#con-start)", marker-end="url(#con-end)")
</template>


<style lang="stylus">
.grid-connection
  fill none
  stroke-width 2
  stroke #4a9eff
</style>
