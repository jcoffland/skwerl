<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import {algoLayout} from './pm6Algo.js'

const CELL = 22, BOX = 16


// An algorithm drawn as the DX7 prints it: operators as numbered boxes,
// carriers lit, lines from each modulator down to what it modulates, the
// carriers on the output line, and feedback as a loop on its operator.
export default {
  name: 'Pm6Algo',

  props: {
    algorithm: {type: Number, default: 1},
    hue:       {type: String, default: '#9cf'},
    fit:       {type: Boolean, default: false},  // sized by CSS, not by cells
  },


  computed: {
    lay() {return algoLayout(this.algorithm)},
    w()   {return this.lay.cols * CELL + 8},
    h()   {return (this.lay.rows + 1) * CELL + 10},

    // Each operator's box, top-left, and centre
    boxes() {
      const {row, col, rows, carrier} = this.lay
      return [1, 2, 3, 4, 5, 6].map(op => {
        const x = 4 + col[op] * CELL + (CELL - BOX) / 2
        const y = 2 + (rows - row[op]) * CELL + (CELL - BOX) / 2
        return {op, x, y, cx: x + BOX / 2, carrier: carrier[op]}
      })
    },

    lines() {
      const at = Object.fromEntries(this.boxes.map(b => [b.op, b]))
      return this.boxes.flatMap(b => this.lay.targets[b.op].map(t =>
        ({x1: b.cx, y1: b.y + BOX, x2: at[t].cx, y2: at[t].y})))
    },

    carriers() {return this.boxes.filter(b => b.carrier)},
    outY()     {return this.h - 4},
    fbBox()    {return this.boxes.find(b => b.op == this.lay.fb)},
    box()      {return BOX},

    // A loop out of the top of the feedback operator and back into it
    fbPath() {
      const b = this.fbBox, r = BOX / 2 + 3
      return `M ${b.cx} ${b.y} v -3 h ${r} v ${BOX + 6} h ${-r} v -3`
    },
  },
}
</script>


<template lang="pug">
svg.pm6-algo(:viewBox="`0 0 ${w} ${h}`", :width="fit ? null : w",
  :height="fit ? null : h")
  line(v-for="(l, i) of lines", :key="'l' + i", v-bind="l", :stroke="hue",
    stroke-width="1")
  line(v-for="b of carriers", :key="'c' + b.op", :x1="b.cx", :x2="b.cx",
    :y1="b.y + box", :y2="outY", :stroke="hue", stroke-width="1")
  line(v-if="carriers.length", :x1="carriers[0].cx",
    :x2="carriers[carriers.length - 1].cx", :y1="outY", :y2="outY",
    :stroke="hue", stroke-width="1")
  path(v-if="fbBox", fill="none", :stroke="hue", stroke-width="1", :d="fbPath")
  g(v-for="b of boxes", :key="b.op")
    rect(:x="b.x", :y="b.y", :width="box", :height="box", rx="2",
      :fill="b.carrier ? hue : '#111'", :stroke="hue", stroke-width="1")
    text(:x="b.cx", :y="b.y + box / 2 + 4", text-anchor="middle",
      :fill="b.carrier ? '#000' : hue") {{b.op}}
</template>


<style lang="stylus">
.pm6-algo
  display block
  flex none

  text
    font-size 10px
    font-family monospace
</style>
