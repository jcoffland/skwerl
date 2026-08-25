<script>
import Canvas     from './Canvas.js'
import liveInputs from './liveInputs.js'
import panelView  from './panelView.js'
import KnobCtrl   from './KnobCtrl.vue'
import FaderCtrl  from './FaderCtrl.vue'
import NumberCtrl from './NumberCtrl.vue'
import SelectCtrl from './SelectCtrl.vue'
import ButtonCtrl from './ButtonCtrl.vue'
import MsgType    from '../engine/MsgType.js'
import {clamp}    from '../engine/portScale.js'


// The Oscilloscope's display: a trace on the face, and a scope proper in the
// bottom panel -- a labelled graticule, the trigger, a channel legend that is
// also its switches, and a cursor readout.
//
// The window is not the view's: `time` and `offset` are inputs the DSP builds
// the trace from, so zooming and panning here write them (see setWin) and what
// comes back is what was actually drawn.  Freeze is a port for the same reason
// -- it blocks the trigger rather than the drawing, so a held capture can still
// be zoomed and panned (see audio/Oscilloscope.process).
//
// The channel switches are the view's own: they say what is looked at, not what
// is captured, and they are not worth an undo entry.

// The controls the component declares, as it declares them.  The panel puts
// them down its side, so a scope is driven from the view rather than from the
// face it is enlarged from.
const WIDGETS = {knob: 'KnobCtrl', fader: 'FaderCtrl', number: 'NumberCtrl',
  select: 'SelectCtrl', button: 'ButtonCtrl'}

// ...and which of them want a knob's worth of height rather than a row's
const TALL = ['knob', 'fader']

// What the window is: what a zoom or a pan moves, and what a reset puts back
const WINDOW = ['time', 'offset', 'scale']

// Graticule divisions, and how often they are labelled
const DIV_X = 10
const DIV_Y = 8
const LABEL = 2

// A notch of the wheel doubles or halves the time base; a pan notch moves a
// fifth of what is on show, whatever the zoom.
const ZOOM = 0.007
const PAN  = 0.2

// A wheel delta is only pixels when the browser says so: Firefox reports lines
// (three to a notch) and a page for a page key.  A notch is ~100px where it is
// pixels at all, so that is what the other two are worth.
const LINE  = 100 / 3
const PAGE  = 400
const NOTCH = 100

const wheelPx = e =>
  e.deltaMode ? e.deltaY * (e.deltaMode == 1 ? LINE : PAGE) : e.deltaY

// How long after the last notch a gesture commits, and how far a press may
// travel before it stops counting as a click
const SETTLE = 350
const SLOP   = 3

// A drawn value in the input's own units.  Few enough digits to read at a
// glance, enough of them that a scaled-up trace still says something.
const fmtAmp = v => {
  const a = Math.abs(v)
  if (!a) return '0'
  return v.toFixed(a < 0.1 ? 3 : a < 1 ? 2 : 1)
}


export default {
  name:         'ScopeView',
  mixins:       [liveInputs, panelView],
  components:   {KnobCtrl, FaderCtrl, NumberCtrl, SelectCtrl, ButtonCtrl},
  inheritAttrs: false,                       // teleport root; forwarded below
  liveInputs:   ['time', 'offset', 'scale', 'level'],


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    ui:     {type: Object},
    config: {type: Object},
    comp:   {type: Object},
  },


  data() {
    return {
      data:   null,     // the last trace sent
      hidden: [],       // channels switched off, by index
      cursor: null,     // where the pointer is across the plot, 0..1
    }
  },


  watch: {
    liveVals: {handler() {this.draw()}, deep: true},
    expanded() {this.$nextTick(() => this.draw())},
  },


  computed: {
    chans()  {return this.config.channels || 1},
    // How many values a channel comes to when the trace is one per pixel.  More
    // than that is a min and a max per pixel (see Oscilloscope.update).
    points() {return this.config.points || 0},
    name()   {return this.comp.name || this.comp.type},

    viewLabel() {return this.name},
    viewIcon()  {return 'fa-area-chart'},


    // What each channel draws in, as the component declared it
    colors() {
      return [...Array(this.chans).keys()].map(ch =>
        this.comp.inputs[`input${ch}`]?.color ??
          `hsl(${300 + ch * 60}, 70%, 60%)`)
    },


    // Which channels have a wire on them, so the switches can show which are
    // showing nothing.  The wires live in the graph the component sits in -- a
    // compound's own, where it is inside one -- and name it by its local id.
    // Null where they cannot be read at all: a face published by a LINKED
    // library compound has no inner component here, so nothing is greyed rather
    // than everything (see engine/Libraries.js).
    wired() {
      const path  = String(this.compID).split('/')
      const id    = path.pop()
      let graph   = this.$root.rootGraph

      for (const p of path) graph = graph?.components?.[p]?.data?.graph
      if (!graph?.connections) return null

      const on = new Set(graph.connections
        .filter(c => c.dstID == id).map(c => c.dstPort))

      return [...Array(this.chans).keys()].map(ch => on.has(`input${ch}`))
    },


    // Which of the window's ports are away from their default, which is what
    // there is to reset
    moved() {
      return WINDOW.filter(port => {
        const cfg = this.comp.inputs[port]
        return cfg && cfg.value != cfg.default
      })
    },


    // The window on show, in seconds from the trigger.  The DSP reads
    // [trigPos - offset - time/2, trigPos - offset + time/2], so across the
    // plot t = -off + time * (f - 0.5); the trigger itself is wherever t is 0.
    win() {
      return {time: Math.max(1e-6, this.live('time', 0.5)),
        off: this.live('offset', 0)}
    },


    // The component's controls, in the order it declares them, each as the
    // widget it declares (see WIDGETS).  A port with no element of its own is
    // not one: the class puts what it wants driven on the face.
    ctrls() {
      const out = []

      for (const el of this.comp.ui || []) {
        const cfg = el.input && this.comp.inputs[el.input]
        if (!cfg || cfg.value == undefined || !WIDGETS[el.ui]) continue

        out.push({key: el.input, port: el.input, cfg, ui: el,
          widget: WIDGETS[el.ui], tall: TALL.includes(el.ui)})
      }

      return out
    },


    // What the trace was multiplied by on its way out, so a readout can undo it
    scale() {return this.live('scale', 1) || 1},


    cursorTime() {
      if (this.cursor == null) return ''
      return this.$fmts.duration.format(this.tAt(this.cursor))
    },


    // What is under the cursor: one value per channel, or the pixel's min and
    // max where the trace is packed as pairs
    cursorVals() {
      const data = this.data
      if (this.cursor == null || !data) return []

      const chans   = this.chans
      const samples = data.length / chans
      const pairs   = !!this.points && this.points < samples
      const n       = pairs ? samples / 2 : samples
      const i       = Math.max(0, Math.min(n - 1,
        Math.round(this.cursor * (n - 1))))
      const out     = []

      const amp = at => fmtAmp(data[at] / this.scale)

      for (let ch = 0; ch < chans; ch++) {
        if (!this.shown(ch)) continue
        const at = ch * samples + (pairs ? i * 2 : i)

        out.push({ch, text: pairs ? `${amp(at)}…${amp(at + 1)}` : amp(at)})
      }

      return out
    },
  },


  // Not reactive: the gesture in progress and the edit it owes
  created() {
    this.drag    = null      // a pan on the big plot
    this.press   = null      // ...and a press on the face, which opens the view
    this.from    = null      // what time/offset were when the gesture started
    this.settleT = null
  },


  mounted() {
    this.draw()
    this.$root.engine.addMsgListener(this.config._index, this.onMessage)
  },


  unmounted() {
    clearTimeout(this.settleT)
    this.$root.engine.removeMsgListener(this.config._index, this.onMessage)
  },


  methods: {
    // Frozen, the component goes on sending: what it stops is the trigger, so
    // the same capture arrives re-drawn over whatever window is asked for
    onMessage(msg) {
      this.data = msg.data
      this.draw()
    },


    // Back to the window the component starts at.  Whatever gesture was still
    // settling commits first, so the history reads as what happened rather than
    // landing a stale zoom on top of the reset.
    reset() {
      this.commit()

      const moved = this.moved
      if (!moved.length) return

      this.$root.command('begin-block', 'reset scope window')

      for (const port of moved) {
        const cfg = this.comp.inputs[port]
        this.$root.command('set-value',
          {id: this.compID, port, start: cfg.value, end: cfg.default})
      }

      this.$root.command('end-block')
    },


    // A channel is drawn, and read out under the cursor, only where there is
    // something to draw: an unwired one is not captured at all, so its trace
    // would be a flat line through the middle and its readout a row of zeroes
    // (see Oscilloscope.update).
    shown(ch) {return !this.hidden[ch] && (this.wired?.[ch] ?? true)},


    toggle(ch) {
      this.hidden[ch] = !this.hidden[ch]
      this.draw()
    },


    chTip(ch) {
      const port = this.comp.inputs[`input${ch}`]?.label
      const name = port ?? `Channel ${ch + 1}`

      return this.wired && !this.wired[ch] ? `${name} — nothing wired` : name
    },


    // --- Zoom and pan -----------------------------------------------------
    // Where a fraction across the plot falls in time, and the inverse
    tAt(f)  {return -this.win.off + this.win.time * (f - 0.5)},
    fOf(t)  {return (t + this.win.off) / this.win.time + 0.5},

    fracOf(e, el) {
      const box = el.getBoundingClientRect()
      return Math.max(0, Math.min(1, (e.clientX - box.left) / box.width))
    },


    // Live to the worker and into the mixin's own values, so the trace, the
    // axis and the knob all move with the gesture rather than waiting for the
    // 30Hz echo.  The set value goes with them: it is what an undo puts back.
    send(port, val) {
      const p = this.comp.inputs[port]
      val     = clamp(p, val)

      this.$root.engine.sendMsg(MsgType.VALUE, p._index, val)
      p.value             = val
      this.liveVals[port] = Float32Array.of(0, val)
    },


    // One edit for the whole gesture, however many notches it took: a step per
    // notch would fill the undo stack, and the two ports move together, so they
    // land as one entry (see NoteMask.onToggle for the block idiom).
    setWin(time, off) {
      this.from ??= {time: this.comp.inputs.time.value,
        offset: this.comp.inputs.offset.value}

      this.send('time', time)
      this.send('offset', off)
      this.draw()

      clearTimeout(this.settleT)
      this.settleT = setTimeout(() => this.commit(), SETTLE)
    },


    commit() {
      clearTimeout(this.settleT)

      const from = this.from
      this.from  = null
      if (!from) return

      const now = {time: this.comp.inputs.time.value,
        offset: this.comp.inputs.offset.value}
      const moved = Object.keys(from).filter(p => from[p] != now[p])
      if (!moved.length) return

      this.$root.command('begin-block', 'scope window')

      for (const port of moved)
        this.$root.command('set-value',
          {id: this.compID, port, start: from[port], end: now[port]})

      this.$root.command('end-block')
    },


    // Ctrl-wheel zooms at the pointer and Shift-wheel pans, which is how the
    // Automation editor and the piano roll both read.  Frozen is no obstacle:
    // the capture is still there to be re-drawn over a new window.
    onWheel(e) {
      const zoom = e.ctrlKey || e.metaKey
      if (!zoom && !e.shiftKey) return

      e.preventDefault()
      e.stopPropagation()

      const {time, off} = this.win
      const d = wheelPx(e)

      if (!zoom) return this.setWin(time, off - d / NOTCH * PAN * time)

      // Held at the pointer: what is under it stays under it, which is what
      // makes zooming in on something feel like zooming in on it.  `time` is
      // the width of the window, so the offset takes up the difference.
      const f    = this.fracOf(e, e.currentTarget)
      const next = clamp(this.comp.inputs.time, time * Math.exp(d * ZOOM))

      this.setWin(next, off + (next - time) * (f - 0.5))
    },


    onPanDown(e) {
      e.stopPropagation()
      e.currentTarget.setPointerCapture(e.pointerId)
      this.drag = {x: e.clientX, off: this.win.off,
        w: e.currentTarget.clientWidth}
    },


    onPanMove(e) {
      this.cursor = this.fracOf(e, e.currentTarget)
      const drag  = this.drag
      if (!drag) return this.draw()

      // A drag moves what is on show with the pointer, so the trace follows the
      // hand: dragging right shows earlier audio, which is a larger offset.
      const dx = (e.clientX - drag.x) / Math.max(1, drag.w)
      this.setWin(this.win.time, drag.off + dx * this.win.time)
    },


    // The capture goes on its own; what is left is to stop panning
    onPanUp() {this.drag = null},


    // --- The face ---------------------------------------------------------
    // Ctrl is the grid's copy drag: leave the press alone so it gets there
    onFaceDown(e) {
      if (e.ctrlKey || e.metaKey) return
      e.stopPropagation()
      e.currentTarget.setPointerCapture(e.pointerId)
      this.press = {x: e.clientX, y: e.clientY}
    },


    // A press that never moved is a click, which opens the panel view
    onFaceUp(e) {
      const press = this.press
      this.press  = null
      if (!press) return

      if (Math.abs(e.clientX - press.x) < SLOP &&
          Math.abs(e.clientY - press.y) < SLOP) this.openView()
    },


    // --- Drawing ----------------------------------------------------------
    draw() {
      this.render(this.$refs.canvas, false)
      this.render(this.$refs.big, true)
    },


    render(el, big) {
      if (!el) return

      const canvas = new Canvas(el)
      canvas.clear()

      if (big) this.graticule(canvas)
      else canvas.drawGrid(7, 7)

      this.marks(canvas)
      this.trace(canvas)
      if (big) this.cursorLine(canvas)
    },


    // Divisions, labelled in time across the bottom and in the input's own
    // units up the left -- the trace is drawn at `scale`, so a line at 1.0 is
    // an input of 1/scale, and that is what the label says.
    graticule(canvas) {
      const {ctx, w, h} = canvas

      ctx.save()
      ctx.font         = '10px monospace'
      ctx.textBaseline = 'alphabetic'
      ctx.strokeStyle  = '#444'

      for (let i = 0; i <= DIV_X; i++) {
        const x = Math.round(i * w / DIV_X) + 0.5

        ctx.beginPath()
        ctx.lineWidth = i == DIV_X / 2 ? 1 : 0.5
        ctx.moveTo(x, 0)
        ctx.lineTo(x, h)
        ctx.stroke()

        if (i % LABEL || i == DIV_X) continue
        ctx.fillStyle = '#888'
        ctx.textAlign = i ? 'center' : 'left'
        ctx.fillText(this.$fmts.duration.format(this.tAt(i / DIV_X)), x, h - 3)
      }

      for (let i = 0; i <= DIV_Y; i++) {
        const y = Math.round(i * h / DIV_Y) + 0.5

        ctx.beginPath()
        ctx.lineWidth = i == DIV_Y / 2 ? 1 : 0.5
        ctx.moveTo(0, y)
        ctx.lineTo(w, y)
        ctx.stroke()

        // The bottom line is not labelled: it would sit in the row the time
        // labels have, and it is the top one negated anyway
        if (i % LABEL || i == DIV_Y) continue
        ctx.fillStyle    = '#888'
        ctx.textAlign    = 'left'
        ctx.textBaseline = i ? 'middle' : 'top'
        ctx.fillText(fmtAmp((1 - 2 * i / DIV_Y) / this.scale), 3, y)
      }

      ctx.restore()
    },


    // Where the trigger fired and what it fired at.  The level is in the
    // input's own units, so it is drawn scaled, exactly as the trace is.
    marks(canvas) {
      const {ctx, w, h} = canvas
      const f = this.fOf(0)

      ctx.save()

      if (0 <= f && f <= 1) {
        const x = Math.round(f * w) + 0.5
        ctx.strokeStyle = '#bbbb00'
        ctx.lineWidth   = 1
        ctx.setLineDash([3, 3])
        ctx.beginPath()
        ctx.moveTo(x, 0)
        ctx.lineTo(x, h)
        ctx.stroke()
      }

      const v = this.live('level', 0) * this.scale

      if (Math.abs(v) <= 1) {
        const y = Math.round(h / 2 - v * h * 0.5) + 0.5
        ctx.strokeStyle = '#bbbb00'
        ctx.setLineDash([])
        ctx.beginPath()
        ctx.moveTo(0, y)
        ctx.lineTo(w, y)
        ctx.stroke()
      }

      ctx.restore()
    },


    // One polyline per channel.  Where the trace is packed as pairs the line
    // spans each pixel's min and max, which is what a scope shows at a time
    // base where a pixel covers whole cycles (see Oscilloscope.update).
    trace(canvas) {
      const data = this.data
      if (!data) return

      const {ctx, w, h} = canvas
      const chans   = this.chans
      const samples = data.length / chans
      if (samples < 2) return

      for (let ch = 0; ch < chans; ch++) {
        if (!this.shown(ch)) continue
        ctx.beginPath()

        for (let i = 0; i < samples; i++) {
          const x = i / (samples - 1) * w
          const y = h / 2 - data[ch * samples + i] * h * 0.5

          if (i) ctx.lineTo(x, y)
          else ctx.moveTo(x, y)
        }

        ctx.strokeStyle = this.colors[ch]
        ctx.lineWidth   = 1.5
        ctx.stroke()
      }
    },


    cursorLine(canvas) {
      if (this.cursor == null) return
      const {ctx, w, h} = canvas
      const x = Math.round(this.cursor * w) + 0.5

      ctx.save()
      ctx.strokeStyle = '#fff'
      ctx.globalAlpha = 0.35
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.lineTo(x, h)
      ctx.stroke()
      ctx.restore()
    },
  },
}
</script>


<template lang="pug">
.scope-view(v-bind="$attrs")
  canvas(ref="canvas", @pointerdown="onFaceDown", @pointerup="onFaceUp",
    @pointercancel="onFaceUp")

//- The scope proper, as a tab of the bottom panel: the trace with its own
//- graticule, and the component's controls down the side
teleport(v-if="expanded", :to="viewSlot")
  .sv-body
    .sv-main
      .sv-toolbar
        button.sv-reset(@click="reset", :disabled="!moved.length",
            title="Time, offset and gain back to their defaults")
          RotateCcwIcon(:size="15")

        //- The legend is the switches: a channel with no wire on it is greyed,
        //- since switching it on shows nothing
        .sv-chans
          button.sv-ch(v-for="(color, ch) in colors", :key="ch",
              :class="{off: hidden[ch], unwired: wired && !wired[ch]}",
              :disabled="wired && !wired[ch]", :style="{color}",
              @click="toggle(ch)", :title="chTip(ch)")
            | {{ch + 1}}

        .sv-hint Ctrl-wheel zooms, Shift-wheel or drag pans

        .sv-read(v-if="cursor != null")
          .sv-t {{cursorTime}}
          .sv-v(v-for="v in cursorVals", :key="v.ch",
            :style="{color: colors[v.ch]}") {{v.text}}

      .sv-plot
        canvas(ref="big", @wheel="onWheel", @pointerdown="onPanDown",
          @pointermove="onPanMove", @pointerup="onPanUp",
          @pointercancel="onPanUp", @pointerleave="cursor = null")

    //- The component's own controls, as it declares them: the real ctrls, so
    //- modulation, typing and MIDI all keep working here
    .sv-side
      .sv-ctrl(v-for="c in ctrls", :key="c.key", :class="{tall: c.tall}")
        component(:is="c.widget", :compID="compID", :port="c.port",
          :config="c.cfg", :ui="c.ui")
</template>


<style lang="stylus">
.scope-view
  display flex
  flex 1
  min-height 0
  width 100%
  height 100%

  > canvas
    flex 1
    min-height 0
    width 100%
    height 100%
    display block

// The scope, as a tab of the bottom panel
.sv-body
  display flex
  flex 1
  min-height 0
  min-width 0
  user-select none

  .sv-main
    display flex
    flex-direction column
    flex 1
    min-width 0

    .sv-toolbar
      display flex
      align-items center
      gap 10px
      padding 4px 8px
      font-size 11px
      color #888

      button
        background transparent
        border 0
        border-radius 3px
        color #eee
        outline none
        padding 3px 6px

        &:not(:disabled)
          cursor pointer

          &:hover
            background #444

      .sv-reset
        display flex
        align-items center

      .sv-chans
        display flex
        gap 2px

        .sv-ch
          font-family monospace
          font-weight bold

          // Switched off keeps the channel's color, faintly: it says which one
          // this is.  Unwired has none to keep.
          &.off
            opacity 0.4

          &.unwired
            color #555 !important

      .sv-hint
        flex 1
        overflow hidden
        white-space nowrap
        text-overflow ellipsis

      .sv-read
        display flex
        gap 10px
        font-family monospace

        .sv-t
          color #ccc

    .sv-plot
      flex 1
      min-height 0
      display flex
      background #000

      canvas
        flex 1
        min-height 0
        width 100%
        height 100%
        display block

  // One column of the component's own controls.  Narrow: a knob is as wide as
  // it is tall, and the plot wants everything else.
  .sv-side
    flex 0 0 92px
    display flex
    flex-direction column
    gap 6px
    overflow-y auto
    padding 8px
    border-left 1px solid #3a3a3a

    .sv-ctrl
      display flex
      flex 0 0 auto
      height 30px

      &.tall
        height 64px

      > *
        flex 1
        min-width 0
</style>
