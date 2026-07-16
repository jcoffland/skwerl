<script>
import Canvas from './Canvas.js'

const KEYW    = 44                          // key column width (px)
const EDGE    = 6                           // resize-handle width (px)
const RULER   = 10                          // loop-marker handle strip (px)
const BLACK   = [1, 3, 6, 8, 10]
const isBlack = n => BLACK.includes(n % 12)
const clamp   = (x, lo, hi) => Math.max(lo, Math.min(hi, x))


export default {
  name: 'PianoRoll',


  props: {
    compID: {type: String},
    comp:   {type: Object},
    config: {type: Object, default: {}},    // state.playhead port
    ui:     {type: Object, default: {}},
  },


  data() {
    return {
      pxPerBeat: 40,                         // x zoom
      rowH:      12,                         // y zoom (semitone height)
      scrollX:   0,                          // beats at left edge
      topNote:   84,                         // MIDI note at top edge
      playhead:  0,                          // 0-1 within pattern
      snap:      0.25,                       // grid, in beats
      selected:  new Set(),
      drag:      null,
    }
  },


  computed: {
    pattern() {
      const d = this.comp.data
      return d.patterns[d.pattern]
    },


    notesPath() {return ['data', 'patterns', this.comp.data.pattern, 'notes']},
    loopStart() {return this.comp.inputs.start?.value ?? 0},
    loopEnd()   {return this.comp.inputs.end?.value ?? 1},
  },


  watch: {
    'comp.data': {handler() {this.draw()}, deep: true},
    pxPerBeat() {this.draw()},
    rowH()      {this.draw()},
    scrollX()   {this.draw()},
    topNote()   {this.draw()},
    playhead()  {this.draw()},
  },


  mounted() {
    this.ro = new ResizeObserver(() => this.draw())
    this.ro.observe(this.$refs.canvas)

    // Non-passive so preventDefault() blocks page scroll / browser zoom
    this.$el.addEventListener('wheel', this.onWheel, {passive: false})

    if (this.config?._index != undefined)
      this.$root.engine.addMsgListener(this.config._index, this.onPlayhead)

    this.draw()
  },


  unmounted() {
    this.ro?.disconnect()
    this.$el.removeEventListener('wheel', this.onWheel)

    if (this.config?._index != undefined)
      this.$root.engine.removeMsgListener(this.config._index, this.onPlayhead)
  },


  methods: {
    onPlayhead(msg) {this.playhead = msg.data},


    // Coordinate mapping
    beatToX(b)  {return KEYW + (b - this.scrollX) * this.pxPerBeat},
    noteToY(n)  {return (this.topNote - n) * this.rowH},
    xToBeat(x)  {return this.scrollX + (x - KEYW) / this.pxPerBeat},
    yToNote(y)  {return this.topNote - Math.floor(y / this.rowH)},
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


    snapTo(b, e, round) {
      if (e && e.altKey) return b
      return round(b / this.snap) * this.snap
    },


    edit(patch, inverse, desc) {
      this.$root.command('edit', {id: this.compID, patch, inverse, desc})
    },


    hitTest(x, y) {
      const n     = this.yToNote(y)
      const notes = this.pattern.notes

      for (let i = notes.length - 1; 0 <= i; i--) {
        const note = notes[i]
        if (note.note != n) continue
        const x0 = this.beatToX(note.t)
        const x1 = this.beatToX(note.t + note.dur)
        if (x < x0 || x1 < x) continue
        return {i, edge: x1 - EDGE <= x}
      }

      return null
    },


    onPointerDown(e) {
      if (e.button == 2) return              // right button: context menu
      e.preventDefault()
      e.stopPropagation()
      this.$el.setPointerCapture(e.pointerId)
      this.$el.focus()
      this.clearGridSelection()              // editing notes deselects comps

      const x = this.startX = this.px(e)
      const y = this.startY = this.py(e)

      if (x < KEYW) {                        // piano key column: audition only
        const n = this.yToNote(y)
        this.sendPreview(n)
        this.drag = {mode: 'key', note: n}
        this.$el.style.cursor = 'pointer'
        this.draw()
        return
      }

      if (y < RULER) {                       // loop-marker handles
        const L = this.pattern.len || 1
        if (Math.abs(x - this.beatToX(this.loopEnd * L)) <= EDGE)
          return this.startMarker('end')
        if (Math.abs(x - this.beatToX(this.loopStart * L)) <= EDGE)
          return this.startMarker('start')
      }

      const hit = this.hitTest(x, y)

      if (hit) {
        if (!this.selected.has(hit.i)) {
          if (!e.shiftKey) this.selected.clear()
          this.selected.add(hit.i)
        } else if (e.shiftKey) this.selected.delete(hit.i)

        this.drag = hit.edge ? {mode: 'resize', dDur: 0}
          : {mode: 'move', dBeat: 0, dNote: 0, copy: e.ctrlKey || e.metaKey}

      } else if (e.shiftKey || e.ctrlKey || e.metaKey)
        this.drag = {mode: 'marquee', x0: x, y0: y, x1: x, y1: y}

      else {
        this.selected.clear()
        const t = Math.max(0, this.snapTo(this.xToBeat(x), e, Math.floor))
        this.drag = {mode: 'create',
          note: {t, note: this.yToNote(y), dur: this.snap, vel: 0.8}}
      }

      this.$el.style.cursor = this.cursor(this.drag.mode)
      this.draw()
    },


    cursor(mode) {
      if (mode == 'move')   return 'move'
      if (mode == 'resize') return 'ew-resize'
      return 'crosshair'
    },


    onPointerMove(e) {
      const x = this.px(e)
      const y = this.py(e)
      const d = this.drag

      if (!d) {
        if (y < RULER && this.nearMarker(x)) this.$el.style.cursor = 'ew-resize'
        else if (x < KEYW) this.$el.style.cursor = 'pointer'
        else {
          const hit = this.hitTest(x, y)
          this.$el.style.cursor = hit ? (hit.edge ? 'ew-resize' : 'move')
            : 'crosshair'
        }
        return
      }

      if (d.mode == 'marker') {
        const L = this.pattern.len || 1
        let frac = clamp(this.snapTo(this.xToBeat(x), e, Math.round), 0, L) / L
        if (d.port == 'start') frac = Math.min(frac, this.loopEnd)
        else frac = Math.max(frac, this.loopStart)
        d.frac = frac
        this.draw()
        return
      }

      if (d.mode == 'key') {
        const n = this.yToNote(y)
        if (n != d.note) {
          d.note = n
          this.sendPreview(n)
          this.draw()
        }
        return
      }

      if (d.mode == 'move') {
        d.dBeat = this.snapTo(this.xToBeat(x) - this.xToBeat(this.startX), e,
          Math.round)
        d.dNote = this.yToNote(y) - this.yToNote(this.startY)

      } else if (d.mode == 'resize')
        d.dDur = this.snapTo(this.xToBeat(x) - this.xToBeat(this.startX), e,
          Math.round)

      else if (d.mode == 'create')
        d.note.dur = Math.max(this.snap,
          this.snapTo(this.xToBeat(x), e, Math.ceil) - d.note.t)

      else if (d.mode == 'marquee') {
        d.x1 = x
        d.y1 = y
      }

      this.draw()
    },


    onPointerUp(e) {
      if (!this.drag) return
      const d   = this.drag
      this.drag = null

      if (d.mode == 'key') {
        this.sendPreview(-1)
        return this.draw()
      }

      if (d.mode == 'marker') {
        const cur = d.port == 'start' ? this.loopStart : this.loopEnd
        if (d.frac != cur)
          this.$root.command('set-value', {id: this.compID, port: d.port,
            key: 'value', start: cur, end: d.frac})
        return this.draw()
      }

      const path  = this.notesPath
      const notes = this.pattern.notes

      if (d.mode == 'create') {
        const i = notes.length
        this.edit([['ins', [...path, i], d.note]], [['del', [...path, i]]],
          'add note')
        this.selected = new Set([i])

      } else if (d.mode == 'move' && d.copy && (d.dBeat || d.dNote)) {
        const patch = []
        const inv   = []
        const sel   = new Set()
        let i = notes.length
        for (const idx of this.selected) {
          const n = notes[idx]
          patch.push(['ins', [...path, i], {
            t:    Math.max(0, n.t + d.dBeat),
            note: clamp(n.note + d.dNote, 0, 127),
            dur:  n.dur,
            vel:  n.vel,
          }])
          sel.add(i)
          i++
        }
        for (let k = i - 1; notes.length <= k; k--)
          inv.push(['del', [...path, k]])
        this.edit(patch, inv, 'copy notes')
        this.selected = sel

      } else if (d.mode == 'move' && (d.dBeat || d.dNote)) {
        const patch = []
        const inv   = []
        for (const i of this.selected) {
          const n    = notes[i]
          const t    = Math.max(0, n.t + d.dBeat)
          const note = clamp(n.note + d.dNote, 0, 127)
          patch.push(['set', [...path, i, 't'], t])
          patch.push(['set', [...path, i, 'note'], note])
          inv.push(['set', [...path, i, 't'], n.t])
          inv.push(['set', [...path, i, 'note'], n.note])
        }
        this.edit(patch, inv, 'move notes')

      } else if (d.mode == 'resize' && d.dDur) {
        const patch = []
        const inv   = []
        for (const i of this.selected) {
          const n = notes[i]
          patch.push(['set', [...path, i, 'dur'], Math.max(this.snap,
            n.dur + d.dDur)])
          inv.push(['set', [...path, i, 'dur'], n.dur])
        }
        this.edit(patch, inv, 'resize notes')

      } else if (d.mode == 'marquee') this.selectInRect(d)

      this.draw()
    },


    selectInRect(d) {
      const b0  = this.xToBeat(Math.min(d.x0, d.x1))
      const b1  = this.xToBeat(Math.max(d.x0, d.x1))
      const n0  = this.yToNote(Math.max(d.y0, d.y1))
      const n1  = this.yToNote(Math.min(d.y0, d.y1))
      const sel = new Set()

      this.pattern.notes.forEach((note, i) => {
        if (n0 <= note.note && note.note <= n1 &&
            b0 < note.t + note.dur && note.t < b1) sel.add(i)
      })

      this.selected = sel
    },


    onContextMenu(e) {
      e.preventDefault()
      e.stopPropagation()                    // don't open the component menu
      const hit = this.hitTest(this.px(e), this.py(e))
      if (!hit) return
      if (!this.selected.has(hit.i)) this.selected = new Set([hit.i])
      this.deleteSelected()
    },


    onKeyDown(e) {
      const k = e.key

      if (k == 'Delete' || k == 'Backspace') {
        e.preventDefault()
        e.stopPropagation()                  // don't let the grid delete us
        return this.deleteSelected()
      }

      if ((e.ctrlKey || e.metaKey) && (k == 'a' || k == 'A')) {
        e.preventDefault()
        e.stopPropagation()
        this.selected = new Set(this.pattern.notes.map((_, i) => i))
        return this.draw()
      }

      let dBeat = 0
      let dNote = 0
      if (k == 'ArrowUp')    dNote =  e.shiftKey ? 12 : 1
      if (k == 'ArrowDown')  dNote = -(e.shiftKey ? 12 : 1)
      if (k == 'ArrowRight') dBeat =  e.shiftKey ? 4 : this.snap
      if (k == 'ArrowLeft')  dBeat = -(e.shiftKey ? 4 : this.snap)

      if ((dBeat || dNote) && this.selected.size) {
        e.preventDefault()
        e.stopPropagation()
        this.nudge(dBeat, dNote)
      }
    },


    nudge(dBeat, dNote) {
      const path  = this.notesPath
      const notes = this.pattern.notes
      const patch = []
      const inv   = []

      for (const i of this.selected) {
        const n = notes[i]
        if (dBeat) {
          patch.push(['set', [...path, i, 't'], Math.max(0, n.t + dBeat)])
          inv.push(['set', [...path, i, 't'], n.t])
        }
        if (dNote) {
          patch.push(['set', [...path, i, 'note'], clamp(n.note + dNote, 0, 127)])
          inv.push(['set', [...path, i, 'note'], n.note])
        }
      }

      if (patch.length) this.edit(patch, inv, 'nudge notes')
    },


    clearGridSelection() {this.$root.$refs.grid?.clearSelection?.()},


    sendPreview(note) {this.$root.engine.previewNote(this.compID, note)},


    startMarker(port) {
      this.drag = {mode: 'marker', port,
        frac: port == 'start' ? this.loopStart : this.loopEnd}
      this.$el.style.cursor = 'ew-resize'
      this.draw()
    },


    markerVal(port) {
      if (this.drag?.mode == 'marker' && this.drag.port == port)
        return this.drag.frac
      return port == 'start' ? this.loopStart : this.loopEnd
    },


    nearMarker(x) {
      const L = this.pattern.len || 1
      return Math.abs(x - this.beatToX(this.loopStart * L)) <= EDGE ||
             Math.abs(x - this.beatToX(this.loopEnd * L)) <= EDGE
    },


    deleteSelected() {
      if (!this.selected.size) return
      const path  = this.notesPath
      const notes = this.pattern.notes
      const idx   = [...this.selected].sort((a, b) => b - a)   // descending
      const patch = idx.map(i => ['del', [...path, i]])
      const inv   = [...idx].reverse().map(i => ['ins', [...path, i], notes[i]])

      this.edit(patch, inv, 'delete notes')
      this.selected = new Set()
      this.draw()
    },


    onWheel(e) {
      e.preventDefault()
      e.stopPropagation()

      if (e.ctrlKey) {
        const f = Math.exp(-e.deltaY * 0.002)
        this.pxPerBeat = clamp(this.pxPerBeat * f, 8, 200)
        this.rowH      = clamp(this.rowH * f, 6, 32)

      } else if (e.shiftKey)
        this.scrollX = Math.max(0, this.scrollX + e.deltaY / this.pxPerBeat)

      else this.topNote = clamp(this.topNote + Math.sign(e.deltaY) * 2, 11, 127)
    },


    // Display geometry of note i, with any active drag transform applied
    noteRect(i) {
      const n = this.pattern.notes[i]
      const d = this.drag
      const sel = this.selected.has(i)
      let {t, note, dur} = n

      if (d && sel) {
        if (d.mode == 'move' && !d.copy) {   // copy leaves originals in place
          t    = Math.max(0, t + d.dBeat)
          note = clamp(note + d.dNote, 0, 127)
        } else if (d.mode == 'resize') dur = Math.max(this.snap, dur + d.dDur)
      }

      return {t, note, dur, sel}
    },


    // Frame the view to all notes (manual — bound to the Fit button)
    fitToNotes() {
      const notes = this.pattern.notes
      if (!notes.length) return

      let minB = Infinity
      let maxB = 0
      let minN = 127
      let maxN = 0
      for (const n of notes) {
        minB = Math.min(minB, n.t)
        maxB = Math.max(maxB, n.t + n.dur)
        minN = Math.min(minN, n.note)
        maxN = Math.max(maxN, n.note)
      }

      const c     = this.$refs.canvas
      const beats = Math.max(1, maxB - minB)
      const semis = Math.max(1, maxN - minN + 1)
      this.pxPerBeat = clamp((c.width - KEYW) / (beats * 1.1), 8, 200)
      this.rowH      = clamp((c.height - 8) / (semis + 4), 6, 32)
      this.scrollX   = Math.max(0, minB - 0.5)
      this.topNote   = Math.min(127, maxN + 2)
    },


    litNotes() {
      const lit  = new Set()
      const pat  = this.pattern
      const beat = this.playhead * pat.len

      for (const n of pat.notes)
        if (n.t <= beat && beat < n.t + n.dur) lit.add(n.note)

      if (this.drag?.mode == 'key') lit.add(this.drag.note)
      return lit
    },


    draw() {
      const el = this.$refs.canvas
      if (!el) return

      const canvas = new Canvas(el)
      const ctx    = canvas.ctx
      const w      = canvas.w
      const h      = canvas.h
      const rowH   = this.rowH
      const ppb    = this.pxPerBeat
      const pat    = this.pattern
      const rows   = Math.ceil(h / rowH) + 1

      canvas.clear('#1e1e1e')

      // Pitch rows
      for (let i = 0; i < rows; i++) {
        const n = this.topNote - i
        const y = this.noteToY(n)
        ctx.fillStyle = isBlack(n) ? '#232323' : '#2a2a2a'
        ctx.fillRect(KEYW, y, w - KEYW, rowH)
        ctx.strokeStyle = n % 12 == 0 ? '#111' : '#191919'
        this.line(ctx, KEYW, y + rowH, w, y + rowH)
      }

      // Grid: bars (4 beats), beats, and 1/16 lines once they're wide enough
      const step  = 5 <= ppb * 0.25 ? 0.25 : 1
      const first = Math.floor(this.scrollX / step)
      for (let i = first; ; i++) {
        const b = i * step
        const x = this.beatToX(b)
        if (w < x) break
        if (x < KEYW) continue
        const bar  = b % 4 == 0
        const beat = b % 1 == 0
        ctx.strokeStyle = bar ? '#6a6a6a' : beat ? '#4d4d4d' : '#383838'
        ctx.lineWidth   = bar ? 1 : beat ? 0.75 : 0.5
        this.line(ctx, x, 0, x, h)
      }
      ctx.lineWidth = 1

      // End-of-pattern marker
      const endX = this.beatToX(pat.len)
      if (KEYW <= endX && endX <= w) {
        ctx.strokeStyle = '#4a3050'
        this.line(ctx, endX, 0, endX, h)
      }

      // Loop markers (draggable + modulatable via the start/end inputs)
      this.drawMarker(ctx, w, h, this.markerVal('start') * pat.len, '#2ecc71')
      this.drawMarker(ctx, w, h, this.markerVal('end') * pat.len, '#e74c3c')

      // Notes
      for (let i = 0; i < pat.notes.length; i++) this.drawNote(ctx, w, rowH,
        ppb, this.noteRect(i))

      if (this.drag?.mode == 'create')
        this.drawNote(ctx, w, rowH, ppb, {...this.drag.note, sel: true})

      // Ghost copies while ctrl-dragging
      if (this.drag?.mode == 'move' && this.drag.copy)
        for (const i of this.selected) {
          const n = pat.notes[i]
          this.drawNote(ctx, w, rowH, ppb, {
            t:    Math.max(0, n.t + this.drag.dBeat),
            note: clamp(n.note + this.drag.dNote, 0, 127),
            dur:  n.dur,
            sel:  true,
          })
        }

      // Marquee
      if (this.drag?.mode == 'marquee') {
        const d  = this.drag
        const rx = Math.min(d.x0, d.x1)
        const ry = Math.min(d.y0, d.y1)
        ctx.fillStyle   = 'rgba(74, 158, 255, 0.15)'
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)'
        ctx.fillRect(rx, ry, Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0))
        ctx.strokeRect(rx, ry, Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0))
      }

      // Playhead
      if (this.playhead) {
        const x = this.beatToX(this.playhead * pat.len)
        if (KEYW <= x && x <= w) {
          ctx.strokeStyle = '#fff'
          this.line(ctx, x, 0, x, h)
        }
      }

      this.drawKeys(ctx, h, rows)
    },


    drawMarker(ctx, w, h, beat, color) {
      const x = this.beatToX(beat)
      if (x < KEYW || w < x) return
      ctx.strokeStyle = color
      ctx.lineWidth   = 1.5
      this.line(ctx, x, 0, x, h)
      ctx.lineWidth   = 1
      ctx.fillStyle   = color
      ctx.fillRect(x - 3, 0, 6, RULER)
    },


    drawNote(ctx, w, rowH, ppb, r) {
      const x  = this.beatToX(r.t)
      const nw = r.dur * ppb
      if (x + nw < KEYW || w < x) return
      const y  = this.noteToY(r.note)
      const xx = Math.max(KEYW, x)

      ctx.fillStyle = r.sel ? '#7ab8ff' : '#4a9eff'
      ctx.fillRect(xx, y + 1, x + nw - xx, rowH - 2)
      ctx.strokeStyle = r.sel ? '#fff' : '#1a4a80'
      ctx.strokeRect(xx + 0.5, y + 1.5, x + nw - xx - 1, rowH - 3)
    },


    drawKeys(ctx, h, rows) {
      const rowH = this.rowH
      const lit  = this.litNotes()

      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, KEYW, h)

      for (let i = 0; i < rows; i++) {
        const n = this.topNote - i
        const y = this.noteToY(n)
        ctx.fillStyle = lit.has(n) ? '#4a9eff'
          : isBlack(n) ? '#1a1a1a' : '#e6e6e6'
        ctx.fillRect(0, y + 0.5, KEYW - 1, rowH - 1)

        if (n % 12 == 0) {
          ctx.fillStyle = '#555'
          ctx.font      = '8px sans-serif'
          ctx.fillText(`C${n / 12 - 1}`, 4, y + rowH - 2)
        }
      }

      ctx.strokeStyle = '#000'
      this.line(ctx, KEYW, 0, KEYW, h)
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
.piano-roll(
  tabindex="0",
  @pointerdown="onPointerDown",
  @pointermove="onPointerMove",
  @pointerup="onPointerUp",
  @pointercancel="onPointerUp",
  @contextmenu="onContextMenu",
  @keydown="onKeyDown"
)
  canvas(ref="canvas")
  button.pr-fit(@pointerdown.stop.prevent="fitToNotes") Fit
</template>


<style lang="stylus">
.piano-roll
  display flex
  flex 1
  min-height 0
  overflow hidden
  background #1e1e1e
  outline none
  touch-action none
  position relative

  .pr-fit
    position absolute
    top 3px
    right 3px
    z-index 2
    font-size 9px
    padding 2px 6px
    color #ccc
    background #333
    border 1px solid #555
    border-radius 3px
    cursor pointer

    &:hover
      background #444

  canvas
    flex 1
    min-height 0
    width 100%
    height 100%
    display block
</style>
