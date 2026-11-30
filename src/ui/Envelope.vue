<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Canvas, {rescaling}       from './Canvas.js'
import voiceDraw    from './voiceDraw.js'
import portGesture  from './portGesture.js'
import {voiceColor, soloColor} from './voiceColor.js'
import stateSub     from './stateSub.js'
import {HR} from './kinds/Lane.js'
import {paintDot} from './kinds/curve/CurveUI.js'
import {isPrimary}  from './pointer.js'

const IDLE    = 0
const ATTACK  = 1
const DECAY   = 2
const SUSTAIN = 3
const RELEASE = 4

const MARGIN = 5

// The corners that can be taken hold of, and what each one sets: the peak is
// the attack, the knee is the decay AND the sustain it lands on, and the tail
// is the release.  Indexes into `pts` -- the bridge corner has nothing of its
// own, since where it starts is the knee and where it ends is the release.
const HANDLES = [
  {i: 1, time: 'attack'},
  {i: 2, time: 'decay', level: true},
  {i: 4, time: 'release'},
]

// How far off a handle a press still takes it, on top of its radius: a fixed
// reach, so a handle on a face-sized plot is no harder to catch than one in the
// panel (as the curve editor's is -- see kinds/Lane.js)
const GRAB = HR + 4


// The ADSR's shape and where each voice has got to in it.  Both are per voice:
// modulate a time or the sustain level and every note that took a different
// value draws its own envelope, in the color the Scope and the filter give that
// voice.  The newest note is the bright one; the rest sit faint behind it.
//
// The stage/level payload (`[stage, level]` per voice) says where the dots go;
// which envelope each dot runs along comes from the ports (see liveInputs).
//
// In the PANEL the shape is also the control: drag a corner of it to set the
// stage it ends.  Not on the face, where the press belongs to the grid -- a
// component whose corners could be grabbed there could not be moved.
export default {
  name:      'Envelope',
  panel:     true,
  panelIcon: 'fa-bar-chart',
  mixins:     [voiceDraw, stateSub, portGesture, rescaling()],
  gestureLabel: 'envelope',
  liveInputs: ['attack', 'decay', 'sustain', 'release'],

  // Whether this is the panel or the picture of one (see elBox.js -- the
  // OBSERVER half of it is not wanted here, as voiceDraw already has one)
  inject: {panelHost: {default: null}},


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    config: {type: Object,  default: {}},
    ui:     {type: Object,  default: {}},
    comp:   {type: Object},
  },


  // Which handle the pointer is on, BY NAME, and reactive because the cursor
  // follows it.  The name and not the handle itself: reactive data hands back a
  // PROXY of an object put into it, so comparing what is read against the entry
  // that was written never matched and nothing ever lit up.
  data() {return {hover: null}},


  // Not reactive: a drag owes an edit rather than a render
  created() {this.drag = null},


  computed: {
    roomy()  {return !!this.panelHost},
    shapes() {return this.voiceDraws('attack', vo => this.env(vo))},
  },


  methods: {
    onMessage(msg) {
      this.stages = msg.data
      this.redraw()
    },


    // Times are drawn on a curve of their own, so a short attack is visible
    // next to a long release
    scale(x) {return Math.log2(x + 1) / Math.log2(9)},


    // ...and back, for a drag: the inverse over the range the axis covers,
    // which is the whole of a time port's own (scale(8) is exactly 1)
    unscale(s) {return Math.pow(9, Math.max(0, Math.min(1, s))) - 1},


    // One voice's envelope, as the four numbers that shape it
    env(vo) {
      return {
        a: this.scale(this.liveAt('attack',  vo, 0.2)),
        d: this.scale(this.liveAt('decay',   vo, 0.7)),
        s: this.liveAt('sustain', vo, 0.7),
        r: this.scale(this.liveAt('release', vo, 0.3)),
      }
    },


    // ...and where that puts it on the canvas.  Attack and decay share the
    // first third each, the sustain bridge runs to two thirds, and the release
    // takes what is left.
    geom(e, w, h) {
      const maxW = w / 3
      const aW   = e.a * maxW
      const dW   = e.d * maxW

      return {aW, dW, rW: e.r * maxW, rX: w * 2 / 3, sY: h * (1 - e.s),
        bridge: aW + dW}
    },


    // A stage's slope, drawn with a slight bend rather than straight
    bend(ctx, p1, p2) {
      const midX = (p1.x + p2.x) / 2
      const midY = (p1.y + p2.y) / 2
      const dX   = (p2.x - p1.x) * 0.15
      const dY   = (p2.y - p1.y) * 0.15
      ctx.quadraticCurveTo(midX - dX, midY + dY, p2.x, p2.y)
    },


    // The corners of one envelope, in canvas px.  Its own method because they
    // are what a drag takes hold of as well as what is drawn (see hit).
    pts(e, w, h) {
      const g = this.geom(e, w, h)

      return [
        {x: 0,             y: h},
        {x: g.aW,          y: 0},    // Attack
        {x: g.bridge,      y: g.sY}, // Decay
        {x: g.rX,          y: g.sY}, // Bridge
        {x: g.rX + g.rW,   y: h},    // Release
      ]
    },


    shape(ctx, e, w, h, live) {
      const pts = this.pts(e, w, h)

      this.pen(ctx, e.vo, live)

      ctx.beginPath()
      ctx.moveTo(pts[0].x, pts[0].y)
      this.bend(ctx, pts[0], pts[1])
      this.bend(ctx, pts[1], pts[2])
      ctx.stroke()

      ctx.setLineDash([5, 5])
      ctx.beginPath()
      ctx.moveTo(pts[2].x, pts[2].y)
      ctx.lineTo(pts[3].x, pts[3].y)
      ctx.stroke()
      ctx.setLineDash([])

      ctx.beginPath()
      ctx.moveTo(pts[3].x, pts[3].y)
      this.bend(ctx, pts[3], pts[4])
      ctx.stroke()

      // Handles, on the shape being played -- one set of them is a reading, and
      // sixteen is a smear.  Drawn as the curve editor draws a point, because
      // that is what they are: the same thing to take hold of, lit the same way
      // under the pointer (see CurveUI.paintDot).
      if (!live) return

      for (const hd of HANDLES)
        paintDot(ctx, pts[hd.i].x, pts[hd.i].y, HR, soloColor(this.hue), this.hue,
          hd.time == this.hover)
    },


    // Where a voice has got to, along its OWN envelope: the level is what the
    // component reports, and the stage says which slope to put it on
    dot(ctx, vo, stage, level, w, h, live) {
      const e = this.env(vo)
      const g = this.geom(e, w, h)
      let x   = 0

      switch (stage) {
      case IDLE: return
      case ATTACK: x = g.aW * level; break

      case DECAY: {
        const range = 1 - e.s
        x = g.aW + g.dW * (range ? (1 - level) / range : 0)
        break
      }

      case SUSTAIN: x = g.bridge; break

      case RELEASE:
        x = g.rX + g.rW * (e.s ? (e.s - level) / e.s : 0)
        break
      }

      ctx.fillStyle = voiceColor(vo, live ? 1 : 0.6, live ? 74 : 62, this.hue)
      ctx.beginPath()
      ctx.arc(x, h * (1 - level), live ? 4 : 3, 0, Math.PI * 2)
      ctx.fill()
    },


    // --- gestures -----------------------------------------------------------

    // Where the pointer is in the space the shape is drawn in: the canvas, with
    // the margin taken off, since the picture is translated by it (see draw)
    at(e) {
      const c   = this.$refs.canvas
      const box = c.getBoundingClientRect()

      return {x: (e.clientX - box.left) / box.width * c.clientWidth - MARGIN,
        y: (e.clientY - box.top) / box.height * c.clientHeight - MARGIN}
    },


    // The shape the handles are ON -- the one being played, which is the one
    // `draw` puts them on -- and the box it was drawn in.  A hit test and a
    // drag both work off exactly what is on screen, so both come here for it.
    shown() {
      const c = this.$refs.canvas
      if (!c) return null

      const w = c.clientWidth - 2 * MARGIN, h = c.clientHeight - 2 * MARGIN

      return {w, h, pts: this.pts(this.shapes[this.shapes.length - 1], w, h)}
    },


    // Which handle is under the pointer, or null.  The NEAREST of them: an
    // envelope with no decay draws the knee on the peak, and the one the
    // pointer is closer to is the one it means.
    hit(at) {
      const s = this.shown()
      if (!s) return null

      let best = null, near = GRAB

      for (const hd of HANDLES) {
        const p = s.pts[hd.i]
        const r = Math.hypot(p.x - at.x, p.y - at.y)
        if (r < near) {near = r; best = hd}
      }

      return best
    },


    onPointerDown(e) {
      if (!this.roomy || !isPrimary(e)) return

      const at = this.at(e)
      const hd = this.hit(at)
      // Nothing to take: the press belongs to the panel behind it
      if (!hd) return

      e.preventDefault()
      e.stopPropagation()
      this.$el.setPointerCapture(e.pointerId)

      const inputs = this.leaf.inputs

      this.drag  = {hd, at, time: inputs[hd.time]?.value ?? 0,
        sustain: inputs.sustain?.value ?? 0}
      this.hover = hd.time
      this.hold(hd.time)
      if (hd.level) this.hold('sustain')
    },


    // A drag is RELATIVE, and in the units the axis is drawn in: the handle is
    // drawn where the DSP put it, which under modulation -- a Voice Spread over
    // the attack, an LFO on the sustain -- is not where the knob is.  So what
    // the pointer moves is the DISTANCE, and taking hold of a handle never
    // changes the value the way an absolute reading of its position would.
    //
    // With nothing modulating it the two are the same thing, since a handle's x
    // IS `scale(time)` across its third of the plot (see geom).
    onPointerMove(e) {
      if (!this.roomy) return

      const at = this.at(e)
      const d  = this.drag

      if (!d) {
        const over = this.hit(at)?.time ?? null
        if (over == this.hover) return
        this.hover = over
        return this.redraw()
      }

      const s = this.shown()

      this.send(d.hd.time,
        this.unscale(this.scale(d.time) + (at.x - d.at.x) / (s.w / 3)))
      if (d.hd.level)
        this.send('sustain', d.sustain + (d.at.y - at.y) / s.h)

      this.redraw()
    },


    onPointerUp() {
      if (!this.drag) return
      this.drag = null
      this.commit()
    },


    // The pointer leaving is not a handle let go: a drag holds the pointer, so
    // this only arrives while there is none
    onLeave() {
      if (this.drag || !this.hover) return
      this.hover = null
      this.redraw()
    },


    draw() {
      // Nothing to draw into: the view is on its way out, or has not been
      // laid out yet.  A message arriving in that window used to throw out of
      // the engine's queue and take every other listener's update with it.
      if (!this.$refs.canvas) return

      const canvas = new Canvas(this.$refs.canvas)
      const ctx    = canvas.ctx
      const w      = canvas.w - 2 * MARGIN
      const h      = canvas.h - 2 * MARGIN

      canvas.clear()
      canvas.drawGrid(3, 0)
      ctx.translate(MARGIN, MARGIN)

      const shapes = this.shapes
      for (let i = 0; i < shapes.length; i++)
        this.shape(ctx, shapes[i], w, h, i == shapes.length - 1)

      const cur = this.liveCurrent('attack')
      const st  = this.stages

      for (let vo = 0; vo * 2 < (st?.length ?? 0); vo++)
        this.dot(ctx, vo, st[vo * 2], st[vo * 2 + 1], w, h, vo == cur)
    },
  },
}
</script>


<template lang="pug">
//- The gestures are the PANEL's: a press on the face belongs to the grid, which
//- selects the component and opens this
.envelope-ui(:class="{'env-grab': hover}", @pointerdown="onPointerDown",
  @pointermove="onPointerMove", @pointerup="onPointerUp",
  @pointercancel="onPointerUp", @pointerleave="onLeave")
  canvas(ref="canvas")
</template>


<style lang="stylus">
.envelope-ui
  display flex
  background #000
  overflow hidden
  min-height 0
  flex 1
  height 100%

  //- Only where there is one to take, which is only in the panel
  &.env-grab
    cursor pointer

  canvas
    flex 1
    min-height 0
    width 100%
    display block
</style>
