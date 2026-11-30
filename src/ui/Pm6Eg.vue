<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import {egTimes, pitchTimes, egDb, pitchSemis, timeText, dbText}
  from './pm6Units.js'

const W = 120, H = 48, M = 4, TOP = 11, SEG = 28, TAU = 0.005
const OFF = M + 3 * SEG                       // the key-off line

// The width a segment of `t` seconds is drawn, on a fixed log scale: a 2ms
// attack is still something to grab next to a 10s decay, and a segment's width
// is its own, so a drag never moves what comes before it
const LOG  = Math.log10(1 + 60 / TAU)
const span = t => 2 + (SEG - 2) * Math.log10(1 + Math.min(t, 60) / TAU) / LOG


// A DX7 EG drawn as it plays -- from silence, through L1, L2 and L3, held to
// the key-off line, and on to L4 -- each segment as long as the engine takes
// over it, at middle C.  `pitch` draws the pitch EG instead, whose levels bend
// the pitch about 50 and which starts at L4, drawn hollow.
//
// Editable, each numbered corner drags where the pointer takes it: up and down
// is its level, and its rate is whichever puts it under the pointer, found by
// running the engine's EG.  One drag is one edit of the whole EG, with what it
// started from (see components/Pm6Editor.vue).
export default {
  name:  'Pm6Eg',
  emits: ['preview', 'edit'],

  props: {
    eg:        {type: Object, required: true},   // {rates, levels}
    rateScale: {type: Number, default: 0},
    pitch:     {type: Boolean, default: false},
    editable:  {type: Boolean, default: false},
    hue:       {type: String, default: '#9cf'},
  },


  data() {return {drag: null, hover: -1}},


  computed: {
    w()   {return W},
    h()   {return H},
    off() {return OFF},
    top() {return TOP},

    times() {return this.timesOf(this.eg)},

    // The corners: where it starts, the end of each segment, the key-off
    // line and the end of the release
    points() {
      const [t1, t2, t3, t4] = this.times
      const [l1, l2, l3, l4] = this.eg.levels
      const y = this.y
      let x = M

      return [{x, y: y(this.pitch ? l4 : 0)}, {x: x += span(t1), y: y(l1)},
        {x: x += span(t2), y: y(l2)}, {x: x += span(t3), y: y(l3)},
        {x: OFF, y: y(l3)}, {x: OFF + span(t4), y: y(l4)}]
    },

    line() {return this.points.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
      .join(' ')},

    // The corners a drag moves, by segment, each with where its number goes:
    // under a high corner, over a low one
    handles() {
      const p = this.points
      return [p[1], p[2], p[3], p[5]].map((q, i) =>
        ({...q, i, ny: q.y < (TOP + H) / 2 ? q.y + 7 : q.y - 3}))
    },

    // What the corner under the pointer, or being dragged, comes to
    label() {
      const i = this.drag?.i ?? this.hover
      if (i < 0) return ''
      const l = this.eg.levels[i]
      return `R${i + 1} ${this.eg.rates[i]} ${timeText(this.times[i])}  ` +
        `L${i + 1} ${l} ${this.pitch ? `${pitchSemis(l).toFixed(1)}st`
          : dbText(egDb(l))}`
    },
  },


  methods: {
    y(l) {return H - M - l / 99 * (H - M - TOP)},


    timesOf(eg) {
      return this.pitch ? pitchTimes(eg) : egTimes(eg, this.rateScale)
    },


    // The rate that draws segment `i` of `eg` `want` wide, or nearest it:
    // slower is wider, so a halving search
    rateFor(eg, i, want) {
      const at = r => span(this.timesOf({...eg,
        rates: eg.rates.with(i, r)})[i])
      let lo = 0, hi = 99
      while (lo < hi) {
        const m = (lo + hi) >> 1
        if (at(m) <= want) hi = m
        else lo = m + 1
      }
      return 0 < lo && Math.abs(at(lo - 1) - want) < Math.abs(at(lo) - want)
        ? lo - 1 : lo
    },


    onDown(e, i) {
      if (!this.editable || e.button) return
      e.preventDefault()
      e.target.setPointerCapture(e.pointerId)
      const r = this.$el.getBoundingClientRect()
      const k = W / r.width
      const p = this.points

      this.drag = {i, k, left: r.left, x: e.clientX, y: e.clientY,
        grab: (e.clientX - r.left) * k - this.handles[i].x,
        from: i < 3 ? p[i].x : OFF, moved: false, at: null,
        start: {rates: [...this.eg.rates], levels: [...this.eg.levels]}}
    },


    // Nothing moves until the pointer has, so a press is not an edit
    onMove(e) {
      const d = this.drag
      if (!d) return
      if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 3) return
      d.moved = true

      const {rates, levels} = d.start, i = d.i
      const dy = (e.clientY - d.y) * d.k
      const l  = Math.round(levels[i] - dy * 99 / (H - M - TOP))
      const eg = {rates, levels: levels.with(i, Math.max(0, Math.min(99, l)))}
      const x  = (e.clientX - d.left) * d.k - d.grab
      eg.rates = rates.with(i, this.rateFor(eg, i, x - d.from))

      const at = d.at || d.start
      if (eg.rates[i] == at.rates[i] && eg.levels[i] == at.levels[i]) return
      d.at = eg
      this.$emit('preview', {path: [], value: eg})
    },


    onUp() {
      const d = this.drag
      this.drag = null
      if (!d?.at) return

      const {at, start, i} = d
      if (at.rates[i] != start.rates[i] || at.levels[i] != start.levels[i])
        this.$emit('edit', {path: [], value: at, start})
    },
  },
}
</script>


<template lang="pug">
svg.pm6-eg(:viewBox="`0 0 ${w} ${h}`", :class="{editable}",
  @pointermove="onMove", @pointerup="onUp", @pointercancel="onUp")
  line.pe-mid(v-if="pitch", :x1="0", :x2="w", :y1="y(50)", :y2="y(50)")
  line.pe-off(:x1="off", :x2="off", :y1="top", :y2="h")
  polyline(:points="line", fill="none", :stroke="hue", stroke-width="1",
    vector-effect="non-scaling-stroke")
  circle.pe-start(v-if="pitch", :cx="points[0].x", :cy="points[0].y", r="1.8",
    :stroke="hue")
  g(v-for="p of handles", :key="p.i")
    circle(:cx="p.x", :cy="p.y", r="2.5", :stroke="hue",
      :fill="drag?.i == p.i || hover == p.i ? hue : '#000'",
      vector-effect="non-scaling-stroke")
    text.pe-n(:x="p.x + 2", :y="p.ny") {{p.i + 1}}
    //- What the pointer grabs: wider than the dot
    circle.pe-hit(:cx="p.x", :cy="p.y", r="6",
      @pointerdown="onDown($event, p.i)", @pointerenter="hover = p.i",
      @pointerleave="hover = -1")
  text.pe-label(v-if="label", x="2", y="7") {{label}}
</template>


<style lang="stylus">
.pm6-eg
  display block
  width 100%
  height auto
  background #0a0d10
  border-radius 2px

  *
    pointer-events none

  .pe-hit
    fill transparent
    pointer-events all

  &.editable .pe-hit
    cursor move

  .pe-mid, .pe-off
    stroke #234
    stroke-width 1
    vector-effect non-scaling-stroke

  .pe-off
    stroke-dasharray 2 2

  .pe-start
    fill none
    stroke-width 1
    opacity 0.6
    vector-effect non-scaling-stroke

  .pe-n
    font-size 5px
    font-family monospace
    fill #678

  .pe-label
    font-size 7px
    font-family monospace
    fill #cde
</style>
