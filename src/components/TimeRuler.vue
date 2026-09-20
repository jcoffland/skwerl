<script>
import {ticks, xOf, posOf, snapPos, clamp, fmtBar, fmtTime, secondsAt, spanOf,
  unitsPerBar} from '../engine/transport.js'
import {freeform} from '../ui/pointer.js'

const LOOP_H  = 9     // the loop strip, above the ticks (px)
const HANDLE  = 5     // grab radius of a loop end (px)
const TIP_PAD = 4     // hover readout box padding (px)

// Neither gesture is visible until you try it, so the ruler says what they are
const TIP = 'Drag the top strip to mark a loop region, its ends to resize it, ' +
  'inside it to move it; drag below to move the play head, double-click to ' +
  'play from there.  Alt for no snap.'


// The song's timeline: bar ticks, the loop region, the play head and a hover
// readout.  Shared by the transport bar and the Automation editor, so the two
// draw one ruler and share its gestures -- see engine/transport.js for the
// model, which is in the song's own unit throughout.
//
// It owns no state: the position, the loop and the view all come in as props
// and every gesture leaves as an event, so the host decides what a seek or a
// loop edit means.
export default {
  name: 'TimeRuler',


  props: {
    view:    {type: Object, required: true},   // {timed, bpm, beats, start, end}
    pos:     {type: Number, default: 0},       // play head, song units
    loop:    {type: Object, default: () => ({on: false, start: 0, end: 0})},
    hover:   {type: Number, default: null},    // another view's hover, to echo
    // Appended to the hover readout: whatever the host has under the cursor
    // that the timeline itself knows nothing about -- an Automation lane's value
    hoverLabel: {type: String, default: ''},
    margins: {type: Object, default: () => ({l: 0, r: 0})},
    // What a seek or a loop edit lands on, in song units: absent is the bar,
    // which is all the transport itself has ever snapped to, and 0 is no snap
    // at all -- an editor with a snap toggle passes its own step or nothing.
    snap:    {type: Number, default: null},
    // Lanes below draw their own; the bar draws the whole ruler
    loopStrip: {type: Boolean, default: true},
  },


  emits: ['seek', 'loop', 'hover', 'commit', 'play'],


  // `cursor` is the only reactive thing here: what the pointer is over decides
  // it, and the canvas is painted by hand (see paint)
  data() {return {TIP, cursor: 'pointer'}},


  watch: {
    view:    {handler() {this.draw()}, deep: true},
    loop:    {handler() {this.draw()}, deep: true},
    margins: {handler() {this.draw()}, deep: true},
    pos()   {this.paint()},
    hover() {this.paint()},
    hoverLabel() {this.paint()},
  },


  mounted() {
    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(this.$refs.root)
    this.resize()
  },


  unmounted() {this.ro?.disconnect()},


  methods: {
    // The plot rect within the canvas buffer.  The margins are the host's, so
    // stacked lanes line up with the ruler above them.
    rect() {
      const c = this.$refs.canvas
      const l = this.margins.l

      return {x: l, w: c.width - l - this.margins.r, h: c.height}
    },


    top()  {return this.loopStrip ? LOOP_H : 0},
    xAt(pos) {const r = this.rect(); return r.x + xOf(this.view, pos, r.w)},

    posAt(x) {
      const r = this.rect()
      return clamp(posOf(this.view, x - r.x, r.w), this.view.start, this.view.end)
    },


    ex(e) {
      const c = this.$refs.canvas, r = c.getBoundingClientRect()
      return (e.clientX - r.left) * (c.width / r.width)
    },


    ey(e) {
      const c = this.$refs.canvas, r = c.getBoundingClientRect()
      return (e.clientY - r.top) * (c.height / r.height)
    },


    // Alt drops the snap for the gesture, as it does everywhere (see
    // docs/Mouse_Input.md).  It was Shift, over a comment claiming the curve
    // editor did the same -- which it does not; it has no snap bypass at all.
    at(e) {return this.snapTo(this.posAt(this.ex(e)), e)},


    // Every edit this makes goes through here, so the modifier and the step are
    // answered in one place: an edge, a seek, and the region's own start when it
    // is dragged whole (see onMove).
    snapTo(pos, e) {
      const q = this.snap ?? unitsPerBar(this.view)
      return freeform(e) || !q ? pos : snapPos(this.view, pos, q)
    },


    resize() {
      const c = this.$refs.canvas
      const w = this.$refs.root.clientWidth
      const h = this.$refs.root.clientHeight
      if (c.width != w || c.height != h) {c.width = w; c.height = h}
      this.draw()
    },


    // Which loop edit a press in the strip starts.  An end within reach is
    // grabbed, inside the region moves the whole thing, and anywhere else
    // starts a new one from that point.
    loopGrab(x) {
      const {start, end} = this.loop
      // Whether looping is ON is not part of it: the strip draws a marked
      // region either way, and ends that are drawn have to be grabbable.  With
      // nothing marked the strip shows the whole song -- a band with no ends of
      // its own -- so a press there marks a region instead.
      if (end <= start) return {mode: 'loop-new'}

      if (Math.abs(x - this.xAt(start)) < HANDLE) return {mode: 'loop-start'}
      if (Math.abs(x - this.xAt(end))   < HANDLE) return {mode: 'loop-end'}

      if (this.xAt(start) < x && x < this.xAt(end))
        return {mode: 'loop-move', grab: this.posAt(x) - start}

      return {mode: 'loop-new'}
    },


    onDown(e) {
      const x = this.ex(e)
      const at = this.at(e)

      if (this.loopStrip && this.ey(e) < LOOP_H) {
        const g = this.loopGrab(x)
        this.drag = {...g, from: at}
        if (g.mode == 'loop-new') this.$emit('loop', {start: at, end: at})

      } else this.drag = {mode: 'seek'}

      this.$refs.canvas.setPointerCapture(e.pointerId)
      this.dragId = e.pointerId
      this.onMove(e)
    },


    // Double-click plays from where it lands.  Not in the loop strip: a drag
    // there marks a region, so a double-click is the tail of one of those.
    onDouble(e) {
      if (this.loopStrip && this.ey(e) < LOOP_H) return
      this.$emit('play', this.at(e))
    },


    // What the pointer is over, said with the pointer: an end of a marked region
    // resizes it, inside one moves it, the rest of the strip marks a new one and
    // below it is a seek.  It is the only thing that says an end can be taken
    // hold of -- the strip draws the region as one block (see stripBar).
    cursorAt(x, y) {
      if (!this.loopStrip || LOOP_H <= y) return 'pointer'

      const {mode} = this.loopGrab(x)

      return mode == 'loop-new' ? 'crosshair'
        : mode == 'loop-move' ? 'grab' : 'ew-resize'
    },


    onMove(e) {
      const x  = this.ex(e)
      const at = this.at(e)

      // The SNAPPED position -- where a seek would land, which is what the
      // marker and the readout are for.  `at` is that already and was computed
      // here anyway; the raw one said where the mouse was (Joseph, 2026-09-20).
      this.$emit('hover', at)

      // Held for the whole drag: an edge dragged past the end of the ruler is
      // still an edge being dragged, and re-reading it there would swap the
      // pointer under the hand mid-gesture
      if (!this.drag) {
        this.cursor = this.cursorAt(x, this.ey(e))
        return
      }

      const {on, start, end} = this.loop
      const span = end - start

      switch (this.drag.mode) {
      case 'seek': return this.$emit('seek', at)
      case 'loop-start':
        return this.$emit('loop', {start: Math.min(at, end), end})
      case 'loop-end':
        return this.$emit('loop', {start, end: Math.max(at, start)})
      case 'loop-move': {
        // The REGION lands on the grid, not the pointer: snapping where the
        // hand is and then taking off where it grabbed leaves the region an
        // arbitrary fraction of a step off it, which is why moving one used to
        // ignore the snap however hard it was set
        const s = Math.max(this.view.start,
          this.snapTo(this.posAt(x) - this.drag.grab, e))
        return this.$emit('loop', {start: s, end: s + span})
      }
      case 'loop-new':
        return this.$emit('loop',
          {start: Math.min(this.drag.from, at), end: Math.max(this.drag.from, at)})
      }
    },


    // A loop drag is one edit however many moves it took, so the host is told
    // once, at the end -- the moves themselves are live and leave no trace
    onUp() {
      if (this.dragId != null)
        this.$refs.canvas.releasePointerCapture?.(this.dragId)
      if (this.drag && this.drag.mode != 'seek') this.$emit('commit')
      this.dragId = null
      this.drag   = null
    },


    onLeave() {
      if (this.drag) return
      this.$emit('hover', null)
      this.cursor = 'pointer'
    },


    draw() {
      const c = this.$refs.canvas
      if (!c || !c.width) return

      let s = this.scene
      if (!s) s = this.scene = document.createElement('canvas')
      if (s.width != c.width || s.height != c.height) {
        s.width  = c.width
        s.height = c.height
      }

      this.renderScene(s.getContext('2d'))
      this.paint()
    },


    // Blit the ruler, then the marker and the readout over it -- the only parts
    // that move every frame
    paint() {
      const c = this.$refs.canvas
      if (!c || !this.scene) return
      const ctx = c.getContext('2d')
      ctx.clearRect(0, 0, c.width, c.height)
      ctx.drawImage(this.scene, 0, 0)

      const top = this.top()

      if (this.hover != null) {
        const x = Math.round(this.xAt(this.hover)) + 0.5
        ctx.strokeStyle = '#666'
        ctx.beginPath()
        ctx.moveTo(x, top)
        ctx.lineTo(x, c.height)
        ctx.stroke()
        this.readout(ctx, x)
      }

      const x = Math.round(this.xAt(this.pos)) + 0.5
      ctx.strokeStyle = '#fff'
      ctx.lineWidth   = 1
      ctx.beginPath()
      ctx.moveTo(x, top)
      ctx.lineTo(x, c.height)
      ctx.stroke()

      // A flag on the head, so it reads as the marker rather than a grid line
      ctx.fillStyle = '#fff'
      ctx.beginPath()
      ctx.moveTo(x - 4, top)
      ctx.lineTo(x + 4, top)
      ctx.lineTo(x, top + 5)
      ctx.closePath()
      ctx.fill()
    },


    // Bar and time under the cursor, boxed so it stays legible over the ticks
    readout(ctx, x) {
      const c    = this.$refs.canvas
      const text = `${fmtBar(this.view, this.hover)}  ` +
        fmtTime(secondsAt(this.view, this.hover)) +
        (this.hoverLabel ? `  ${this.hoverLabel}` : '')

      ctx.font  = '10px sans-serif'
      const w   = ctx.measureText(text).width + TIP_PAD * 2
      const at  = clamp(x + 6, 0, c.width - w)
      const y   = this.top()

      ctx.fillStyle = 'rgba(0, 0, 0, 0.8)'
      ctx.fillRect(at, y + 1, w, 13)
      ctx.fillStyle = '#ddd'
      ctx.textAlign = 'left'
      ctx.fillText(text, at + TIP_PAD, y + 11)
    },


    renderScene(ctx) {
      const c   = this.$refs.canvas
      const r   = this.rect()
      const v   = this.view
      const top = this.top()

      ctx.clearRect(0, 0, c.width, c.height)
      ctx.fillStyle = '#1a1a1a'
      ctx.fillRect(r.x, top, r.w, c.height - top)

      if (spanOf(v) <= 0) return

      const {step, bars, beats} = ticks(v, r.w)
      const perBeat = (v.timed ? 60 / v.bpm : 1)
      const first   = Math.floor(v.start / (perBeat * v.beats))
      const last    = Math.ceil(v.end / (perBeat * v.beats))

      // Beat lines, then bar lines over them, then the labelled ones -- each
      // level only drawn while it is far enough apart to read
      ctx.lineWidth = 1

      if (beats) {
        ctx.strokeStyle = '#2a2a2a'
        ctx.beginPath()
        for (let b = first; b <= last; b++)
          for (let i = 1; i < v.beats; i++) {
            const x = Math.round(this.xAt((b * v.beats + i) * perBeat)) + 0.5
            ctx.moveTo(x, top)
            ctx.lineTo(x, c.height)
          }
        ctx.stroke()
      }

      ctx.font      = '10px sans-serif'
      ctx.textAlign = 'left'

      for (let b = first; b <= last; b++) {
        const x     = Math.round(this.xAt(b * v.beats * perBeat)) + 0.5
        const major = !(b % step)
        if (!major && !bars) continue

        ctx.strokeStyle = major ? '#4a4a4a' : '#333'
        ctx.beginPath()
        ctx.moveTo(x, major ? top : c.height - 5)
        ctx.lineTo(x, c.height)
        ctx.stroke()

        if (major && 0 <= b) {
          ctx.fillStyle = '#999'
          ctx.fillText(`${b + 1}`, x + 3, top + 10)
        }
      }

      if (this.loopStrip) this.renderLoop(ctx)
      else this.renderBand(ctx, 0, c.height)
    },


    // The loop strip.  Drawn as a track in its own right rather than as empty
    // space above the ticks: it is the only thing that says a region can be
    // dragged there, and with nothing marked there would otherwise be nothing
    // on it at all.
    renderLoop(ctx) {
      const c = this.$refs.canvas
      const r = this.rect()

      ctx.fillStyle = '#0d0d0d'
      ctx.fillRect(r.x, 0, r.w, LOOP_H)
      ctx.strokeStyle = '#2e2e2e'
      ctx.beginPath()
      ctx.moveTo(r.x, LOOP_H - 0.5)
      ctx.lineTo(r.x + r.w, LOOP_H - 0.5)
      ctx.stroke()

      this.renderBand(ctx, LOOP_H, c.height)

      const {on, start, end} = this.loop

      // Looping with nothing marked wraps the whole song (see AudioProcessor),
      // so that is what the strip shows
      if (end <= start)
        return this.stripBar(ctx, r.x, r.x + r.w, on ? '#5a4a1e' : '#1b1b1b')

      this.stripBar(ctx, this.xAt(start), this.xAt(end), on ? '#ffcc33' : '#555')
    },


    stripBar(ctx, x0, x1, color) {
      ctx.fillStyle = color
      ctx.fillRect(x0, 1, Math.max(2, x1 - x0), LOOP_H - 2)
    },


    // The region tinted down the plot, which is what shows the alignment when
    // lanes are stacked under it
    renderBand(ctx, top, bottom) {
      const {on, start, end} = this.loop
      if (!on || end <= start) return

      const x0 = this.xAt(start)
      ctx.fillStyle = 'rgba(255, 204, 51, 0.09)'
      ctx.fillRect(x0, top, this.xAt(end) - x0, bottom - top)
    },
  },
}
</script>


<template lang="pug">
.time-ruler(ref="root")
  canvas(ref="canvas", :title="loopStrip ? TIP : ''", :style="{cursor}",
    @pointerdown="onDown",
    @dblclick="onDouble",
    @pointermove="onMove",
    @pointerup="onUp",
    @pointercancel="onUp",
    @pointerleave="onLeave",
    @lostpointercapture="onUp")
</template>


<style lang="stylus">
.time-ruler
  position relative
  width 100%
  height 100%

  canvas
    display block
    width 100%
    height 100%
    cursor pointer
</style>
