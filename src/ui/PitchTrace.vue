<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Canvas, {rescaling}       from './Canvas.js'
import {voiceColor} from './voiceColor.js'
import {NOTE_NAMES} from '../engine/note.js'
import {CUSTOM, noteFlags} from '../algo/quantize.js'
import {elData}    from '../components/uiElement.js'
import elemLeaf     from './elemLeaf.js'
import stateSub     from './stateSub.js'
import elBox from './elBox.js'


// The autotune graph: note lanes with the scale's degrees lit, the detected
// pitch faint and the corrected pitch bright over it, per voice.  The
// component sweeps its window in place; this draws it SCROLLED -- columns
// reordered from the cursor -- so now is always the right edge, which is how
// a pitch-over-time trace reads.  A NaN column is a gap and the line breaks
// there: unvoiced audio has no pitch, and a chord across the gap would invent
// one (see ScopePlot).
//
// The payload is self-describing ([current voice, points, cursor] then, per
// voice, [live, ...detected, ...corrected], all in fractional note numbers);
// the scale shading reads the same inputs the notemask beside it does.

const HEAD = 3
const PAD  = 1.5    // semitones of headroom around the traces
const SPAN = 7      // the least the window ever shows

// Below these, lane lines and note labels are noise, not information
const MIN_LANE  = 4
const MIN_LABEL = 9


export default {
  name:      'PitchTrace',
  panel:     true,
  panelIcon: 'fa-music',
  mixins: [elBox, elemLeaf, stateSub, rescaling()],


  props: {
    compID: {type: String},
    comp:   {type: Object},
    config: {type: Object, required: true},
    ui:     {type: Object, default: {}},
  },


  computed: {
    // The component's, not this element's -- so off the leaf, which is what
    // also works on a compound face (see elemLeaf)
    scale() {return this.leaf.inputs?.scale?.value ?? CUSTOM},
    flags() {return noteFlags(this.scale, elData(this.comp, this.ui)?.notes)},

    root() {
      const v = Math.round(this.leaf.inputs?.root?.value || 0)
      return ((v % 12) + 12) % 12
    },
  },


  mounted() {this.draw()},


  methods: {
    onMessage(msg) {
      this.data = msg.data
      this.draw()
    },


    // The note range on show: whatever the live traces cover, padded, and
    // never less than SPAN semitones
    range(voices, points, stride) {
      const d = this.data
      let lo = Infinity, hi = -Infinity

      for (let vo = 0; vo < voices; vo++) {
        const base = HEAD + vo * stride
        if (!d[base]) continue

        for (let i = 1; i <= 2 * points; i++) {
          const n = d[base + i]
          if (!isFinite(n)) continue
          if (n < lo) lo = n
          if (hi < n) hi = n
        }
      }

      if (hi < lo) return null

      lo = Math.floor(lo - PAD)
      hi = Math.ceil(hi + PAD)
      while (hi - lo < SPAN) {hi++; if (hi - lo < SPAN) lo--}
      return [lo, hi]
    },


    y(note) {return (this.hi - note) / (this.hi - this.lo) * this.h},


    // The lanes: a band per semitone, scale degrees lit, C labelled
    lanes(ctx) {
      const laneH = this.h / (this.hi - this.lo)

      for (let n = this.lo; n < this.hi; n++) {
        const pc = ((n - this.root) % 12 + 12) % 12
        const yT = this.y(n + 1)

        if (this.flags[pc]) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.06)'
          ctx.fillRect(0, yT, this.w, laneH)
        }

        if (MIN_LANE <= laneH) {
          ctx.strokeStyle = '#333'
          ctx.lineWidth   = 0.5
          ctx.beginPath()
          ctx.moveTo(0, yT)
          ctx.lineTo(this.w, yT)
          ctx.stroke()
        }

        if (MIN_LABEL <= laneH && !(n % 12)) {
          ctx.fillStyle = '#777'
          ctx.font      = '8px monospace'
          ctx.fillText(`C${n / 12 - 1}`, 2, yT + laneH * 0.5 + 3)
        }
      }
    },


    // One trace, scrolled: column (cursor+1+i) % points lands at x slot i
    trace(ctx, base, points, cursor, color, width) {
      const d = this.data
      let down = false

      ctx.beginPath()
      ctx.strokeStyle = color
      ctx.lineWidth   = width
      ctx.lineJoin    = 'round'

      for (let i = 0; i < points; i++) {
        const n = d[base + (cursor + 1 + i) % points]
        if (!isFinite(n)) {down = false; continue}

        const x = (i + 0.5) / points * this.w
        if (down) ctx.lineTo(x, this.y(n))
        else {ctx.moveTo(x, this.y(n)); down = true}
      }

      ctx.stroke()
    },


    draw() {
      // Nothing to draw into: the view is on its way out, or has not been
      // laid out yet.  A message arriving in that window used to throw out of
      // the engine's queue and take every other listener's update with it.
      if (!this.$refs.canvas) return

      const canvas = new Canvas(this.$refs.canvas)
      const ctx    = canvas.ctx
      const d      = this.data

      this.w = canvas.w
      this.h = canvas.h

      canvas.clear()

      if (!d || d.length <= HEAD) return

      const current = d[0] | 0
      const points  = d[1] | 0
      const cursor  = d[2] | 0
      const stride  = 1 + 2 * points
      const voices  = points ? (d.length - HEAD) / stride : 0

      const span = this.range(voices, points, stride)
      if (!span) return
      ;[this.lo, this.hi] = span

      this.lanes(ctx)

      // The sounding voice last, so it lands on top of the faint ones
      for (let pass = 0; pass < 2; pass++)
        for (let vo = 0; vo < voices; vo++) {
          const live = vo == current
          if (live != !!pass) continue

          const base = HEAD + vo * stride
          if (!d[base]) continue

          this.trace(ctx, base + 1, points, cursor,
            voiceColor(vo, live ? 0.35 : 0.15), 1)
          this.trace(ctx, base + 1 + points, points, cursor,
            voiceColor(vo, live ? 1 : 0.4), live ? 1.5 : 1)
        }

      // The newest corrected value, marked on the current voice
      const base = HEAD + current * stride
      if (!(current < voices) || !d[base]) return

      const n = d[base + 1 + points + cursor]
      if (!isFinite(n)) return

      ctx.beginPath()
      ctx.fillStyle = voiceColor(current, 1, 70)
      ctx.arc(this.w - 0.5 / points * this.w, this.y(n), 2.5, 0, Math.PI * 2)
      ctx.fill()
    },
  }
}
</script>

<template lang="pug">
.pitch-trace
  canvas(ref="canvas")
</template>

<style lang="stylus" scoped>
</style>
