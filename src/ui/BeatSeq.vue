<script>
import MsgType       from '../engine/MsgType.js'
import Dialog        from '../components/Dialog.vue'
import registry      from '../engine/MediaRegistry.js'
import mediaHolder   from './mediaHolder.js'
import {MODS, POW2}  from '../engine/MusicalTime.js'

const MAXSTEPS = 1024
const DIVS     = Object.keys(MODS)
const clamp    = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

// Sanitize a pattern read from a file
const cleanPattern = p => ({
  steps: clamp(Math.round(+p.steps || 1), 1, MAXSTEPS),
  vels:  (Array.isArray(p.vels) ? p.vels : []).map(v => clamp(+v || 0, 0, 1)),
})


// A file's step size; a missing or bogus entry keeps the current setting
const cleanSize = (file, cur) => ({
  numer: POW2.includes(+file.numer) ? +file.numer : cur.numer,
  denom: POW2.includes(+file.denom) ? +file.denom : cur.denom,
  mod:   DIVS.includes(file.mod)    ? file.mod    : cur.mod,
})

export default {
  name: 'BeatSeq',
  components: {Dialog},
  mixins:     [mediaHolder],
  mediaKind:  'beatseq',
  inheritAttrs: false,                       // teleport root; forwarded below


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    config: {type: Object, default: {}},    // state.playhead port
    ui:     {type: Object, default: {}},
  },


  data() {
    return {
      playhead: 0,                           // 0-1 within the pattern
      expanded: false,                       // fullscreen editing overlay
      slot:     null,                        // the dialog body, once mounted
    }
  },


  // Drag state is deliberately not reactive: nothing renders from it (the
  // canvas is drawn imperatively) and a reactive proxy of its velocity array
  // cannot be postMessage'd to the worker.
  created() {this.drag = null},


  computed: {
    pattern() {
      const d = this.comp.data
      return d.patterns[d.pattern]
    },


    steps() {return clamp(Math.round(this.pattern.steps || 1), 1, MAXSTEPS)},

    velsPath() {return ['data', 'patterns', this.comp.data.pattern, 'vels']},
    pow2()     {return POW2},
    divs()     {return DIVS},


    bankLabel() {
      const d = this.comp.data
      return `${d.pattern + 1}/${d.patterns.length}`
    },
  },


  watch: {
    'comp.data': {handler() {this.draw()}, deep: true},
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
    velAt(y)    {return clamp(1 - y / this.$refs.canvas.height, 0, 1)},


    edit(patch, inverse, desc) {
      this.$root.command('edit',
        {id: this.compID, port: this.port, patch, inverse, desc})
    },


    // Velocities are written as one whole-array op: values past `steps` are
    // preserved (so shrinking a pattern isn't destructive) and holes filled.
    nextVels() {
      const vels = this.pattern.vels.slice()
      for (let i = 0; i < this.steps; i++) vels[i] = vels[i] || 0
      return vels
    },


    setVels(vels, desc) {
      const path = this.velsPath
      this.edit([['set', path, vels]], [['set', path, this.pattern.vels]], desc)
    },


    changed(vels) {
      const cur = this.pattern.vels
      if (vels.length != cur.length) return true
      return vels.some((v, i) => v != (cur[i] || 0))
    },


    // Live audio while dragging: worker only, no undo entry
    preview(vels) {
      this.$root.engine.previewEdit(this.compID,
        [['set', this.velsPath, vels]], this.port)
    },


    onPointerDown(e) {
      if (e.button && e.button != 2) return
      e.preventDefault()
      e.stopPropagation()
      this.$refs.root.setPointerCapture(e.pointerId)
      this.dragId = e.pointerId
      this.$refs.root.focus()
      this.clearGridSelection()              // editing steps deselects comps

      this.drag = {vels: this.nextVels(), erase: e.button == 2}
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
      const val  = d.erase ? 0 : this.velAt(y)
      const n    = d.last == undefined ? 0 : Math.abs(step - d.last)

      if (!n) d.vels[step] = val
      else {
        const dir = Math.sign(step - d.last)
        for (let i = 1; i <= n; i++)
          d.vels[d.last + i * dir] = d.lastVal + (val - d.lastVal) * i / n
      }

      d.last    = step
      d.lastVal = val
      this.preview(d.vels)
      this.draw()
    },


    onPointerUp() {
      if (!this.drag) return
      const vels = this.drag.vels
      this.drag  = null
      this.release()

      if (this.changed(vels)) this.setVels(vels, 'velocities')
      else this.draw()
    },


    // Abort an in-progress drag without committing (Esc, or lost capture)
    cancelDrag() {
      if (!this.drag) return
      this.drag = null
      this.release()
      this.preview(this.pattern.vels.slice())   // revert the worker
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


    onContextMenu(e) {
      e.preventDefault()
      e.stopPropagation()                    // don't open the component menu
    },


    onKeyDown(e) {
      if (e.key != 'Escape' || !this.drag) return   // else let it bubble
      e.preventDefault()
      e.stopPropagation()
      this.cancelDrag()
    },


    async toggleExpand() {
      this.expanded = !this.expanded

      if (this.expanded) {
        window.addEventListener('keydown', this.onEscKey)
        await this.$nextTick()                 // the sequencer has landed inside
        this.$refs.dialog.open().then(() => {
          this.expanded = false
          this.$nextTick(() => this.draw())
        })

      } else {
        window.removeEventListener('keydown', this.onEscKey)
        this.$refs.dialog.close()
      }

      this.$nextTick(() => this.draw())
    },


    // The dialog closes itself on Escape; this only has to get in the way of
    // that while a drag is running, which Escape abandons instead.
    onEscKey(e) {
      if (e.key != 'Escape' || !this.drag) return
      e.preventDefault()
      this.cancelDrag()
    },


    clearGridSelection() {this.$root.$refs.grid?.clearSelection?.()},


    // Transport: pulse the start/stop trigger inputs (also patchable)
    pulse(port) {
      const idx = this.comp.inputs[port]?._index
      if (idx != undefined) this.$root.engine.sendMsg(MsgType.PULSE, idx, 1)
    },


    setSteps(val) {
      const steps = clamp(Math.round(+val || 1), 1, MAXSTEPS)
      const cur   = this.pattern.steps
      if (steps == cur) return
      const path = ['data', 'patterns', this.comp.data.pattern, 'steps']
      this.edit([['set', path, steps]], [['set', path, cur]], 'set steps')
    },


    // Step size settings live in data (they are not modulation targets)
    setData(key, val) {
      const cur = this.comp.data[key]
      if (val == cur) return
      this.edit([['set', ['data', key], val]],
        [['set', ['data', key], cur]], 'set ' + key)
    },


    clearPattern() {
      const vels = this.nextVels()
      for (let i = 0; i < this.steps; i++) vels[i] = 0
      if (this.changed(vels)) this.setVels(vels, 'clear pattern')
    },


    setBank(i) {
      const d = this.comp.data
      i = clamp(i, 0, d.patterns.length - 1)
      if (i == d.pattern) return
      this.edit([['set', ['data', 'pattern'], i]],
        [['set', ['data', 'pattern'], d.pattern]], 'switch bank')
    },


    addBank() {
      const d = this.comp.data
      const i = d.patterns.length
      this.edit(
        [['ins', ['data', 'patterns', i], {steps: this.steps, vels: []}],
          ['set', ['data', 'pattern'], i]],
        [['set', ['data', 'pattern'], d.pattern],
          ['del', ['data', 'patterns', i]]], 'add bank')
    },


    dupBank() {
      const d    = this.comp.data
      const i    = d.patterns.length
      const copy = {steps: this.steps, vels: this.pattern.vels.slice()}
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


    // What a library beat replaces (see mediaHolder): every bank and the step
    // size together, since a bank on the wrong grid is not the beat that was
    // saved.  Load, audition and save all go through the library, which is also
    // where getting a file on or off the disk lives.
    async mediaData(uri) {
      let file

      try {file = await registry.json(uri)}
      catch (e) {
        this.$root.message(`Could not read beats: ${e.message}`)
        return null
      }

      const patterns = file.patterns
      if (!Array.isArray(patterns) || !patterns.length) {
        this.$root.message('No patterns in that file')
        return null
      }

      return {patterns: patterns.map(cleanPattern), pattern: 0,
        ...cleanSize(file, this.comp.data)}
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
      const vels  = this.drag ? this.drag.vels : this.pattern.vels
      const bw    = w / steps
      const pad   = 3 <= bw ? 1 : 0
      const barW  = Math.max(1, bw - pad * 2)

      ctx.fillStyle = '#1e1e1e'
      ctx.fillRect(0, 0, w, h)

      // Shade alternating groups of 4 so the beat reads at any step count
      ctx.fillStyle = '#262626'
      for (let i = 0; i < steps; i += 8) ctx.fillRect(i * bw, 0, 4 * bw, h)

      // A divider per step, and a brighter one per group of 4, each once the
      // steps are wide enough to tell apart; the shading carries denser ones
      if (4 <= bw) this.divisions(ctx, h, bw, 1, 1, '#4d4d4d')
      if (8 <= bw) this.divisions(ctx, h, bw, 4, 4, '#6a6a6a')

      for (let i = 0; i < steps; i++) {
        const v = vels[i] || 0
        if (!v) continue
        const x  = i * bw + pad
        const bh = Math.max(1, v * (h - 2))
        ctx.fillStyle = '#4a9eff'
        ctx.fillRect(x, h - bh, barW, bh)
        ctx.fillStyle = '#cfe6ff'
        ctx.fillRect(x, h - bh, barW, Math.min(2, bh))   // cap for readability
      }

      ctx.strokeStyle = '#444'                // floor, so rests still read
      this.line(ctx, 0, h - 0.5, w, h - 0.5)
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
//- The expanded editor is the shared frame (see Dialog.vue).  The sequencer is
//- teleported into it rather than re-rendered there, so expanding never
//- rebuilds the canvas.  The frame itself lives on the body: left inline it
//- would be a second root, and so a direct child of the UI cell, whose sizing
//- rules are not meant for a dialog.
teleport(to="body")
  MediaGallery(v-if="browsing", :kind="mediaKind", @pick="onPickMedia",
    @audition="onAuditionMedia", @close="onCloseBrowser")
  Dialog.bs-dialog(ref="dialog")
    template(#header)
      h2
        .fa.fa-th
        span {{comp.name || 'Beat Seq'}}
      .md-tools
        i.fa.fa-folder-open(@click="browsing = true",
          title="Browse the library")
        i.fa.fa-floppy-o(@click="saveToLibrary", title="Save to the library")
    .bs-dialog-body(ref="slot")

teleport(:to="slot || 'body'", :disabled="!expanded")
  .beat-seq(
    v-bind="$attrs",
    ref="root",
    :class="{'bs-expanded': expanded}",
    tabindex="0",
    @pointerdown="onPointerDown",
    @pointermove="onPointerMove",
    @pointerup="onPointerUp",
    @pointercancel="onPointerUp",
    @lostpointercapture="onLostCapture",
    @contextmenu="onContextMenu",
    @keydown="onKeyDown"
  )
    .bs-toolbar(@pointerdown.stop="noop", @wheel.stop="noop")
      button(@click="pulse('start')", title="Start") ▶
      button(@click="pulse('stop')", title="Stop") ■
      span.bs-sep
      button(@click="setBank(comp.data.pattern - 1)", title="Previous bank") ‹
      span.bs-bank {{bankLabel}}
      button(@click="setBank(comp.data.pattern + 1)", title="Next bank") ›
      button(@click="addBank", title="Add bank") +
      button(@click="dupBank", title="Duplicate bank") ⧉
      button(@click="delBank", title="Delete bank") ✕
      span.bs-sep
      span.bs-steps(title="Number of steps")
        | Steps
        input(type="number", min="1", max="1024", :value="steps",
          @change="setSteps($event.target.value)", @keydown.stop="noop")
      span.bs-ratio(title="Step size, in note values")
        select.bs-sel(:value="comp.data.numer",
          @change="setData('numer', +$event.target.value)")
          option(v-for="n in pow2", :value="n") {{n}}
        | :
        select.bs-sel(:value="comp.data.denom",
          @change="setData('denom', +$event.target.value)")
          option(v-for="n in pow2", :value="n") {{n}}
      select.bs-sel(:value="comp.data.mod", title="Step division",
        @change="setData('mod', $event.target.value)")
        option(v-for="m in divs", :value="m") {{m}}
      span.bs-sep
      button(@click="browsing = true", title="Load beats from the library") Load
      button(@click="saveToLibrary", title="Save beats to the library") Save
      button(@click="clearPattern", title="Clear pattern") Clear
      button(@click="toggleExpand",
        :title="expanded ? 'Collapse (Esc)' : 'Expand'") {{expanded ? '⤡' : '⤢'}}
    canvas(ref="canvas")
</template>


<style lang="stylus">
.beat-seq
  display flex
  flex-direction column
  flex 1
  min-height 0
  overflow hidden
  background #1e1e1e
  outline none
  touch-action none

  // Inside the dialog it just fills the body; the frame does the rest
  &.bs-expanded
    width 100%
    height 100%


  .bs-toolbar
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

    select.bs-sel
      font-size 10px
      line-height 1
      color #ccc
      background #333
      border 1px solid #555
      border-radius 3px

    .bs-steps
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

    .bs-ratio
      display flex
      align-items center
      gap 2px
      font-size 10px
      color #ccc

    .bs-bank
      font-size 10px
      color #ccc
      min-width 30px
      text-align center

    .bs-sep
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
    cursor ns-resize


// The shared frame (see Dialog.vue), sized for the sequencer
.bs-dialog
  width 92vw
  max-width none
  height 50vh
  max-height none

  .dialog-content
    display flex
    padding 0
    overflow hidden

  .bs-dialog-body
    display flex
    flex 1
    min-width 0
</style>
