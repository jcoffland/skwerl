<script>
import Dialog      from '../components/Dialog.vue'
import {DIVISIONS} from '../engine/MusicalTime.js'

const MAXSTEPS = 1024
const clamp    = (x, lo, hi) => Math.max(lo, Math.min(hi, x))


// Reusable step-grid editor: a bank of patterns, each `steps` long, carrying
// one 0-1 value array per lane (velocity, length, ...).  Collapsed it is a
// read-only preview; clicking it opens the dialog, which is where the toolbar
// and all editing live.  The grid is teleported into the dialog rather than
// re-rendered there, so opening never rebuilds the canvas.
//
// The host supplies the lanes and owns everything the pattern means; the data
// shape (config.data.patterns / .pattern / .div) is this editor's, and edits go
// through the generic `edit` command, so undo and the worker come for free.
export default {
  name: 'StepSeq',
  components: {Dialog},
  inheritAttrs: false,                       // teleport root; forwarded below


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    config: {type: Object, default: {}},    // state.playhead port
    // [{key, label, default, color, cap}]; the first lane gates the rest -- a
    // step with no value there is a rest, and has no length to show
    lanes:  {type: Array, required: true},
    icon:   {type: String, default: 'th'},
    label:  {type: String, default: 'Steps'},
  },


  data() {
    return {
      playhead: 0,                           // 0-1 within the pattern
      expanded: false,                       // the editing dialog is open
      slot:     null,                        // the dialog body, once mounted
      mode:     this.lanes[0].key,           // lane being edited
    }
  },


  // Drag state is deliberately not reactive: nothing renders from it (the
  // canvas is drawn imperatively) and a reactive proxy of its value array
  // cannot be postMessage'd to the worker.
  created() {this.drag = null},


  computed: {
    pattern() {
      const d = this.comp.data
      return d.patterns[d.pattern]
    },


    steps() {return clamp(Math.round(this.pattern.steps || 1), 1, MAXSTEPS)},
    lane()  {return this.laneOf(this.mode)},
    divs()  {return DIVISIONS},


    bankLabel() {
      const d = this.comp.data
      return `${d.pattern + 1}/${d.patterns.length}`
    },
  },


  watch: {
    'comp.data': {handler() {this.draw()}, deep: true},
    lanes()     {this.draw()},
    mode()      {this.draw()},
    playhead()  {this.paint()},              // per-frame: blit cache + playhead
  },


  mounted() {
    this.slot = this.$refs.slot             // teleport target, once it exists
    this.ro = new ResizeObserver(() => this.draw())
    this.ro.observe(this.$refs.canvas)

    if (this.config?._index != undefined)
      this.$root.engine.addMsgListener(this.config._index, this.onPlayhead)

    this.draw()
  },


  unmounted() {
    this.ro?.disconnect()
    window.removeEventListener('keydown', this.onEscKey)

    if (this.config?._index != undefined)
      this.$root.engine.removeMsgListener(this.config._index, this.onPlayhead)
  },


  methods: {
    onPlayhead(msg) {this.playhead = msg.data},
    noop() {},


    laneOf(key) {return this.lanes.find(l => l.key == key) ?? this.lanes[0]},
    lanePath(key) {
      return ['data', 'patterns', this.comp.data.pattern, key]
    },


    // Map client coords to canvas-buffer coords.  The grid may be CSS-scaled
    // (pan/zoom), so the displayed rect differs from the drawing buffer.
    px(e) {
      const c = this.$refs.canvas
      const r = c.getBoundingClientRect()
      return (e.clientX - r.left) * (c.width / r.width)
    },


    py(e) {
      const c = this.$refs.canvas
      const r = c.getBoundingClientRect()
      return (e.clientY - r.top) * (c.height / r.height)
    },


    barW()      {return this.$refs.canvas.width / this.steps},
    stepAt(x)   {return clamp(Math.floor(x / this.barW()), 0, this.steps - 1)},
    valAt(y)    {return clamp(1 - y / this.$refs.canvas.height, 0, 1)},


    edit(patch, inverse, desc) {
      this.$root.command('edit',
        {id: this.compID, port: this.port, patch, inverse, desc})
    },


    // A lane is written as one whole-array op: values past `steps` are
    // preserved (so shrinking a pattern isn't destructive) and holes filled.
    nextVals(key) {
      const def  = this.laneOf(key).default
      const vals = (this.pattern[key] ?? []).slice()
      for (let i = 0; i < this.steps; i++) vals[i] = vals[i] ?? def
      return vals
    },


    setVals(key, vals, desc) {
      const path = this.lanePath(key)
      this.edit([['set', path, vals]],
        [['set', path, this.pattern[key] ?? []]], desc)
    },


    changed(key, vals) {
      const cur = this.pattern[key] ?? []
      const def = this.laneOf(key).default
      if (vals.length != cur.length) return true
      return vals.some((v, i) => v != (cur[i] ?? def))
    },


    // Live audio while dragging: worker only, no undo entry
    preview(key, vals) {
      this.$root.engine.previewEdit(this.compID,
        [['set', this.lanePath(key), vals]], this.port)
    },


    onPointerDown(e) {
      if (e.button && e.button != 2) return

      // Collapsed: a preview only.  The right button is the component's menu,
      // and Ctrl is the grid's copy drag -- neither is ours to eat.
      if (!this.expanded) {
        if (e.button || e.ctrlKey || e.metaKey) return
        e.preventDefault()
        e.stopPropagation()
        return this.open()
      }

      e.preventDefault()
      e.stopPropagation()
      this.$refs.root.setPointerCapture(e.pointerId)
      this.dragId = e.pointerId
      this.$refs.root.focus()

      this.drag = {key: this.mode, vals: this.nextVals(this.mode),
        erase: e.button == 2}
      this.paintAt(this.px(e), this.py(e))
    },


    onPointerMove(e) {
      if (this.drag) this.paintAt(this.px(e), this.py(e))
    },


    // Set the step under the pointer.  Steps skipped by a fast drag are ramped
    // from the last value, so a diagonal gesture draws a slope.
    paintAt(x, y) {
      const d    = this.drag
      const step = this.stepAt(x)
      const val  = d.erase ? this.laneOf(d.key).default : this.valAt(y)
      const n    = d.last == undefined ? 0 : Math.abs(step - d.last)

      if (!n) d.vals[step] = val
      else {
        const dir = Math.sign(step - d.last)
        for (let i = 1; i <= n; i++)
          d.vals[d.last + i * dir] = d.lastVal + (val - d.lastVal) * i / n
      }

      d.last    = step
      d.lastVal = val
      this.preview(d.key, d.vals)
      this.draw()
    },


    onPointerUp() {
      if (!this.drag) return
      const {key, vals} = this.drag
      this.drag = null
      this.release()

      if (this.changed(key, vals))
        this.setVals(key, vals, 'set ' + this.laneOf(key).label.toLowerCase())
      else this.draw()
    },


    // Abort an in-progress drag without committing (Esc, or lost capture)
    cancelDrag() {
      if (!this.drag) return
      const key = this.drag.key
      this.drag = null
      this.release()
      this.preview(key, (this.pattern[key] ?? []).slice())   // revert the worker
      this.draw()
    },


    release() {
      const el = this.$refs.root
      if (!el) return
      if (this.dragId != null && el.hasPointerCapture?.(this.dragId))
        el.releasePointerCapture(this.dragId)
      this.dragId = null
    },


    // Capture can be lost without a pointerup (e.g. element re-parented)
    onLostCapture() {this.cancelDrag()},


    // Collapsed the grid is inert, so the component's own menu should open
    onContextMenu(e) {
      if (!this.expanded) return
      e.preventDefault()
      e.stopPropagation()                    // don't open the component menu
    },


    onKeyDown(e) {
      if (e.key != 'Escape' || !this.drag) return   // else let it bubble
      e.preventDefault()
      e.stopPropagation()
      this.cancelDrag()
    },


    async open() {
      if (this.expanded) return
      this.expanded = true
      window.addEventListener('keydown', this.onEscKey)
      await this.$nextTick()                 // the grid has landed inside

      const closed = this.$refs.dialog.open()
      this.draw()                            // the body has a size only now
      await closed

      window.removeEventListener('keydown', this.onEscKey)
      this.expanded = false
      this.$nextTick(() => this.draw())
    },


    // The dialog closes itself on Escape; this only has to get in the way of
    // that while a drag is running, which Escape abandons instead.
    onEscKey(e) {
      if (e.key != 'Escape' || !this.drag) return
      e.preventDefault()
      this.cancelDrag()
    },


    setSteps(val) {
      const steps = clamp(Math.round(+val || 1), 1, MAXSTEPS)
      const cur   = this.pattern.steps
      if (steps == cur) return
      const path = ['data', 'patterns', this.comp.data.pattern, 'steps']
      this.edit([['set', path, steps]], [['set', path, cur]], 'set steps')
    },


    // Twice as long, the current pattern copied into the new half
    double() {
      const steps = this.steps * 2
      if (MAXSTEPS < steps) return
      const base  = ['data', 'patterns', this.comp.data.pattern]
      const patch = [['set', [...base, 'steps'], steps]]
      const inv   = [['set', [...base, 'steps'], this.pattern.steps]]

      for (const lane of this.lanes) {
        const vals = this.nextVals(lane.key).slice(0, this.steps)
        patch.push(['set', [...base, lane.key], [...vals, ...vals]])
        inv.push(['set', [...base, lane.key], this.pattern[lane.key] ?? []])
      }

      this.edit(patch, inv, 'double steps')
    },


    // Every lane back to its default, over the current steps only
    clear() {
      const patch = []
      const inv   = []

      for (const lane of this.lanes) {
        const vals = this.nextVals(lane.key)
        for (let i = 0; i < this.steps; i++) vals[i] = lane.default
        if (!this.changed(lane.key, vals)) continue
        const path = this.lanePath(lane.key)
        patch.push(['set', path, vals])
        inv.push(['set', path, this.pattern[lane.key] ?? []])
      }

      if (patch.length) this.edit(patch, inv, 'clear pattern')
    },


    // Ports, as opposed to setData's config.data settings
    setValue(port, end) {
      const start = this.comp.inputs[port]?.value
      if (start === end) return
      this.$root.command('set-value', {id: this.compID, port, start, end})
    },


    // Step size settings live in data (they are not modulation targets)
    setData(key, val) {
      const cur = this.comp.data[key]
      if (val == cur) return
      this.edit([['set', ['data', key], val]],
        [['set', ['data', key], cur]], 'set ' + key)
    },


    setBank(i) {
      const d = this.comp.data
      i = clamp(i, 0, d.patterns.length - 1)
      if (i == d.pattern) return
      this.edit([['set', ['data', 'pattern'], i]],
        [['set', ['data', 'pattern'], d.pattern]], 'switch bank')
    },


    // A new bank is empty on every lane; a duplicate is this one, verbatim
    addBank() {
      const d   = this.comp.data
      const i   = d.patterns.length
      const pat = {steps: this.steps}
      for (const lane of this.lanes) pat[lane.key] = []

      this.edit(
        [['ins', ['data', 'patterns', i], pat],
          ['set', ['data', 'pattern'], i]],
        [['set', ['data', 'pattern'], d.pattern],
          ['del', ['data', 'patterns', i]]], 'add bank')
    },


    dupBank() {
      const d    = this.comp.data
      const i    = d.patterns.length
      const copy = {steps: this.steps}
      for (const lane of this.lanes)
        copy[lane.key] = (this.pattern[lane.key] ?? []).slice()

      this.edit(
        [['ins', ['data', 'patterns', i], copy],
          ['set', ['data', 'pattern'], i]],
        [['set', ['data', 'pattern'], d.pattern],
          ['del', ['data', 'patterns', i]]], 'duplicate bank')
    },


    delBank() {
      const d = this.comp.data
      if (d.patterns.length <= 1) return
      const i       = d.pattern
      const removed = d.patterns[i]
      const active  = Math.min(i, d.patterns.length - 2)
      this.edit(
        [['del', ['data', 'patterns', i]],
          ['set', ['data', 'pattern'], active]],
        [['ins', ['data', 'patterns', i], removed],
          ['set', ['data', 'pattern'], i]], 'delete bank')
    },


    // Rebuild the cached bars, then paint them plus the playhead.  Runs only
    // when the pattern/size changes -- NOT on every playhead frame.
    draw() {
      const el = this.$refs.canvas
      if (!el) return
      const w = el.clientWidth
      const h = el.clientHeight
      if (!w || !h) return
      if (el.width  != w) el.width  = w
      if (el.height != h) el.height = h

      let s = this.scene
      if (!s) s = this.scene = document.createElement('canvas')
      if (s.width  != w) s.width  = w
      if (s.height != h) s.height = h

      this.renderScene(s.getContext('2d'), w, h)
      this.paint()
    },


    // Blit the cached bars, then overlay the current step and playhead.  Cheap
    // enough to run every animation frame.
    paint() {
      const el = this.$refs.canvas
      if (!el || !this.scene) return
      const ctx = el.getContext('2d')
      const w   = el.width
      const h   = el.height
      const bw  = this.barW()
      const x   = this.playhead * w
      ctx.drawImage(this.scene, 0, 0)

      ctx.fillStyle = 'rgba(255, 255, 255, 0.12)'
      ctx.fillRect(Math.floor(x / bw) * bw, 0, Math.max(1, bw), h)
      ctx.strokeStyle = '#fff'
      this.line(ctx, x, 0, x, h)
    },


    renderScene(ctx, w, h) {
      const steps = this.steps
      const bw    = w / steps
      const gate  = this.lanes[0]           // the lane that says what sounds

      ctx.fillStyle = '#1e1e1e'
      ctx.fillRect(0, 0, w, h)

      // Shade alternating groups of 4 so the beat reads at any step count
      ctx.fillStyle = '#262626'
      for (let i = 0; i < steps; i += 8) ctx.fillRect(i * bw, 0, 4 * bw, h)

      // A divider per step, and a brighter one per group of 4, each once the
      // steps are wide enough to tell apart; the shading carries denser ones
      if (4 <= bw) this.divisions(ctx, h, bw, 1, 1, '#4d4d4d')
      if (8 <= bw) this.divisions(ctx, h, bw, 4, 4, '#6a6a6a')

      // The lane being edited, over a ghost of the gate lane -- which steps
      // sound at all is context every other lane is read against
      if (this.mode == gate.key) this.bars(ctx, w, h, gate, 1, null)
      else {
        this.bars(ctx, w, h, gate, 0.3, null)
        this.bars(ctx, w, h, this.lane, 1, this.vals(gate.key))
      }

      ctx.strokeStyle = '#444'                // floor, so rests still read
      this.line(ctx, 0, h - 0.5, w, h - 0.5)
    },


    // The values to draw for a lane: the live drag copy while it is the one
    // being dragged, else what is committed
    vals(key) {
      const d = this.drag
      return d?.key == key ? d.vals : this.pattern[key] ?? []
    },


    // One bar per step, height = value.  `sounds`, when given, is the gate
    // lane's values: a step that rests has nothing to show here.
    bars(ctx, w, h, lane, alpha, sounds) {
      const steps = this.steps
      const bw    = w / steps
      const pad   = 3 <= bw ? 1 : 0
      const barW  = Math.max(1, bw - pad * 2)
      const vals  = this.vals(lane.key)

      ctx.globalAlpha = alpha

      for (let i = 0; i < steps; i++) {
        const v = vals[i] ?? lane.default
        if (!v || (sounds && !sounds[i])) continue
        const x  = i * bw + pad
        const bh = Math.max(1, v * (h - 2))
        ctx.fillStyle = lane.color
        ctx.fillRect(x, h - bh, barW, bh)
        ctx.fillStyle = lane.cap
        ctx.fillRect(x, h - bh, barW, Math.min(2, bh))   // cap for readability
      }

      ctx.globalAlpha = 1
    },


    // Step dividers from `from`, every `every` steps, in one path
    divisions(ctx, h, bw, from, every, color) {
      ctx.strokeStyle = color
      ctx.beginPath()

      for (let i = from; i < this.steps; i += every) {
        const x = Math.round(i * bw) + 0.5   // crisp, whatever the step width
        ctx.moveTo(x, 0)
        ctx.lineTo(x, h)
      }

      ctx.stroke()
    },


    line(ctx, x0, y0, x1, y1) {
      ctx.beginPath()
      ctx.moveTo(x0, y0)
      ctx.lineTo(x1, y1)
      ctx.stroke()
    },
  },
}
</script>


<template lang="pug">
//- The editor is the shared frame (see Dialog.vue).  The grid is teleported
//- into it rather than re-rendered there, so opening never rebuilds the canvas.
//- The frame itself lives on the body: left inline it would be a second root,
//- and so a direct child of the UI cell, whose sizing rules are not meant for a
//- dialog.
teleport(to="body")
  Dialog.ss-dialog(ref="dialog")
    template(#header)
      h2
        .fa(:class="`fa-${icon}`")
        span {{label}}
      .md-tools
        slot(name="tools")
        i.fa.fa-eraser(@click="clear", title="Clear the pattern")
    .ss-dialog-body(ref="slot")

teleport(:to="slot || 'body'", :disabled="!expanded")
  .step-seq(
    v-bind="$attrs",
    ref="root",
    :class="{'ss-expanded': expanded}",
    tabindex="0",
    @pointerdown="onPointerDown",
    @pointermove="onPointerMove",
    @pointerup="onPointerUp",
    @pointercancel="onPointerUp",
    @lostpointercapture="onLostCapture",
    @contextmenu="onContextMenu",
    @keydown="onKeyDown"
  )
    //- Editing is the dialog's; collapsed there is nothing for a toolbar to do
    .ss-toolbar(v-if="expanded", @pointerdown.stop="noop", @wheel.stop="noop")
      button(@click="setBank(comp.data.pattern - 1)", title="Previous bank") ‹
      span.ss-bank {{bankLabel}}
      button(@click="setBank(comp.data.pattern + 1)", title="Next bank") ›
      button(@click="addBank", title="Add bank") +
      button(@click="dupBank", title="Duplicate bank") ⧉
      button(@click="delBank", title="Delete bank") ✕
      span.ss-sep
      span.ss-steps(title="Number of steps")
        | Steps
        input(type="number", min="1", max="1024", :value="steps",
          @change="setSteps($event.target.value)", @keydown.stop="noop")
      button(@click="double", title="Double the steps, pattern and all") ×2
      select.ss-sel(:value="comp.data.div", title="Step size, in note values",
        @change="setData('div', $event.target.value)")
        option(v-for="d in divs", :value="d") {{d}}
      select.ss-sel(v-if="comp.inputs.play", :value="comp.inputs.play.value",
        title="What a gate edge starts",
        @change="setValue('play', $event.target.value)")
        option(v-for="m in comp.inputs.play.choices", :value="m") {{m}}
      template(v-if="1 < lanes.length")
        span.ss-sep
        select.ss-sel(:value="mode", title="What a drag edits",
          @change="mode = $event.target.value")
          option(v-for="l in lanes", :value="l.key") {{l.label}}
    canvas(ref="canvas")
</template>


<style lang="stylus">
.step-seq
  display flex
  flex-direction column
  flex 1
  min-height 0
  overflow hidden
  background #1e1e1e
  outline none
  touch-action none

  // Inside the dialog it just fills the body; the frame does the rest
  &.ss-expanded
    width 100%
    height 100%

    canvas
      cursor ns-resize

  .ss-toolbar
    display flex
    align-items center
    gap 2px
    height 18px
    padding 0 4px
    background #262626
    border-bottom 1px solid #111
    overflow-x auto

    > *
      flex-shrink 0

    button
      font-size 10px
      line-height 1
      padding 1px 5px
      color #ccc
      background #333
      border 1px solid #555
      border-radius 3px
      cursor pointer

      &:hover
        background #444

    select.ss-sel
      font-size 10px
      line-height 1
      color #ccc
      background #333
      border 1px solid #555
      border-radius 3px

    .ss-steps
      display flex
      align-items center
      gap 3px
      font-size 10px
      color #ccc

      input
        width 4em
        font-size 10px
        color #ccc
        background #333
        border 1px solid #555
        border-radius 3px

    .ss-bank
      font-size 10px
      color #ccc
      min-width 30px
      text-align center

    .ss-sep
      width 1px
      height 12px
      margin 0 3px
      background #444

  canvas
    flex 1
    min-height 0
    width 100%
    height 100%
    display block
    cursor pointer


// The shared frame (see Dialog.vue), sized for the sequencer
.ss-dialog
  width 92vw
  max-width none
  height 50vh
  max-height none

  .dialog-content
    display flex
    padding 0
    overflow hidden

  .ss-dialog-body
    display flex
    flex 1
    min-width 0
</style>
