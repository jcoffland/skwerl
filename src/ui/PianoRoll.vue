<script>
import MIDIFile from '../algo/MIDIFile.js'
import registry from '../engine/MediaRegistry.js'
import mediaHolder from './mediaHolder.js'
import panelView   from './panelView.js'
import {midiPattern, patternLen} from '../engine/mediaDrop.js'
import {NOTE_NAMES, SCALES} from '../engine/note.js'
import {elData} from '../components/uiElement.js'

const KEYW    = 44                          // key column width (px)
const EDGE    = 6                           // resize-handle width (px)
const RULER   = 10                          // loop-marker handle strip (px)
const LANEH   = 64                          // velocity/pressure/glide lane (px)
const MINDUR  = 1 / 64                       // shortest note (beats); Alt-resize
const BLACK   = [1, 3, 6, 8, 10]
const ROW     = ['#2a2a2a', '#232323']       // grid row fill: white, black
const ROWOFF  = ['#171717', '#131313']       // ... off the selected scale
const NOTECOL = ['#4a9eff', '#7ab8ff']       // note fill: plain, selected
const NOTEOFF = ['#2d5c8a', '#4e7cad']       // ... off the selected scale
const isBlack = n => BLACK.includes(((n % 12) + 12) % 12)
const clamp   = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const pc      = n => ((n % 12) + 12) % 12   // pitch class

let clipboard = null                        // shared across piano rolls


export default {
  name: 'PianoRoll',
  mixins:     [mediaHolder, panelView],
  mediaKind:  'midi',
  inheritAttrs: false,                       // teleport root; forwarded below


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    config: {type: Object, default: {}},    // state.playhead port
    ui:     {type: Object, default: {}},
    // Declared so the generic element title (see UIView) stays off the root:
    // one native tooltip over the whole canvas can't name what it points at
    title:  {type: String},
  },


  data() {
    return {
      pxPerBeat: 40,                         // x zoom
      rowH:      12,                         // y zoom (semitone height)
      scrollX:   0,                          // beats at left edge
      topNote:   84,                         // MIDI note at top edge
      playhead:  0,                          // 0-1 within pattern
      tip:       '',                         // tooltip for what is hovered
      snap:      0.25,                       // grid, in beats
      selected:  new Set(),
      drag:      null,
      importData: null,
      lane:      '',                         // '' | vel | pres | glide
      recording: false,                      // capturing live MIDI
    }
  },


  // None of it reactive: the canvases are drawn imperatively.
  //  - recPending: note -> {beat, vel} while held
  //  - scenes:     one cached scene per canvas; they are different sizes
  //  - pview:      the face preview's own fitted view (see fitView)
  //  - vp:         that view, while it is the one being drawn against
  created() {
    this.recPending = new Map()
    this.scenes     = new Map
    this.pview      = null
    this.vp         = null
    this.editCv     = null
  },


  computed: {
    data() {return elData(this.comp, this.ui)},

    viewLabel() {return this.comp.name || 'Piano Roll'},
    viewIcon()  {return 'fa-music'},


    pattern() {
      const d = this.data
      return d.patterns[d.pattern]
    },


    notesPath() {return ['data', 'patterns', this.data.pattern, 'notes']},
    start()     {return this.comp.inputs.start?.value ?? 0},
    end()       {return this.comp.inputs.end?.value ?? 1},

    // The expression lane belongs to the editor; the preview is all pattern
    laneOn()    {return this.expanded && !!this.lane},


    bankLabel() {
      const d = this.data
      return `${d.pattern + 1}/${d.patterns.length}`
    },


    bars() {return Math.max(1, Math.round(this.pattern.len / 4))},


    noteNames()  {return NOTE_NAMES},
    scaleNames() {return Object.keys(SCALES)},
    scaleName()  {return this.data.scale ?? 'Chromatic'},
    scaleRoot()  {return this.data.root ?? 0},
    scaleLock()  {return this.data.scaleLock ?? true},
    channel()    {return this.data.channel ?? 0},

    scaleSet() {
      if (this.scaleName == 'Chromatic') return null
      return new Set(SCALES[this.scaleName] || [])
    },
  },


  watch: {
    data: {handler() {this.draw()}, deep: true},
    pxPerBeat() {this.draw()},
    rowH()      {this.draw()},
    scrollX()   {this.draw()},
    topNote()   {this.draw()},
    playhead()  {this.paint()},          // per-frame: blit cache + playhead
    lane()      {this.draw()},
    // Port values land on the graph only when the worker echoes the command
    // back, so the markers have to be redrawn then, not on release
    start()     {this.draw()},
    end()       {this.draw()},

    // The editor comes and goes; opening it fits the notes to it, which the
    // preview's own fit is not
    expanded(on) {
      if (on) window.addEventListener('keydown', this.onEscKey)
      else {
        window.removeEventListener('keydown', this.onEscKey)
        this.ro?.unobserve(this.editCv)
        this.editRoot?.removeEventListener('wheel', this.onWheel)
        this.scenes.delete(this.editCv)
        this.editCv = this.editRoot = null
      }

      this.$nextTick(() => {
        if (on) {
          this.ro.observe(this.editCv = this.$refs.editCanvas)
          // Non-passive so preventDefault() blocks page scroll / browser zoom
          this.editRoot = this.$refs.editRoot
          this.editRoot.addEventListener('wheel', this.onWheel, {passive: false})
        }

        this.draw()
        if (on) this.fitToNotes()
      })
    },
  },


  mounted() {
    this.ro = new ResizeObserver(() => this.draw())   // draw refits the view
    this.ro.observe(this.$refs.canvas)

    if (this.config?._index != undefined)
      this.$root.engine.addMsgListener(this.config._index, this.onPlayhead)

    this.draw()
  },


  unmounted() {
    this.ro?.disconnect()
    this.editRoot?.removeEventListener('wheel', this.onWheel)
    window.removeEventListener('keydown', this.onEscKey)

    if (this.recording) {
      this.$root.engine?.midiHandler?.off('note', this.onRecMIDINote)
      this.previewAllOff()
    }

    if (this.config?._index != undefined)
      this.$root.engine.removeMsgListener(this.config._index, this.onPlayhead)
  },


  methods: {
    onPlayhead(msg) {this.playhead = msg.data},


    // The view a render is drawn against: the preview's fitted one while that is
    // what is being drawn, else the editor's own zoom and scroll
    v() {return this.vp ?? this},


    // Coordinate mapping
    beatToX(b)  {const v = this.v(); return KEYW + (b - v.scrollX) * v.pxPerBeat},
    noteToY(n)  {const v = this.v(); return (v.topNote - n) * v.rowH},
    // The other way round is only ever asked by the pointer, which is the
    // editor's, so these two need no override
    xToBeat(x)  {return this.scrollX + (x - KEYW) / this.pxPerBeat},
    yToNote(y)  {return Math.ceil(this.topNote - y / this.rowH)},
    // Map client coords to canvas-buffer coords.  The grid may be CSS-scaled
    // (pan/zoom), so the displayed rect differs from the drawing buffer.
    px(e) {
      const c = this.$refs.editCanvas
      const r = c.getBoundingClientRect()
      return (e.clientX - r.left) * (c.width / r.width)
    },


    py(e) {
      const c = this.$refs.editCanvas
      const r = c.getBoundingClientRect()
      return (e.clientY - r.top) * (c.height / r.height)
    },


    snapTo(b, e, round) {
      if (e && e.altKey) return b
      return round(b / this.snap) * this.snap
    },


    edit(patch, inverse, desc) {
      this.$root.command('edit',
        {id: this.compID, port: this.port, patch, inverse, desc})
    },


    // Ports, as opposed to edit's config.data settings
    setValue(port, end) {
      const start = this.comp.inputs[port]?.value
      if (start === end) return
      this.$root.command('set-value', {id: this.compID, port, start, end})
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


    // A press on the face opens the editor, whether or not it is already open --
    // it brings its tab back to the front.  Ctrl is the grid's copy drag and the
    // right button the component's menu; neither is ours to eat.
    onPreviewDown(e) {
      if (e.button || e.ctrlKey || e.metaKey) return
      e.preventDefault()
      e.stopPropagation()
      this.open()
    },


    onPointerDown(e) {
      if (e.button == 2) return              // right button: context menu

      e.preventDefault()
      e.stopPropagation()
      this.$refs.editRoot.setPointerCapture(e.pointerId)
      this.dragId = e.pointerId
      this.$refs.editRoot.focus()
      this.clearGridSelection()              // editing notes deselects comps

      const x = this.startX = this.px(e)
      const y = this.startY = this.py(e)

      if (this.lane && KEYW <= x && this.laneTop() <= y)
        return this.startLane(x, y)

      if (x < KEYW && y < this.laneTop()) {  // piano key column: audition only
        const n = this.yToNote(y)
        this.sendPreview(n)
        this.drag = {mode: 'key', note: n}
        this.$refs.editRoot.style.cursor = 'pointer'
        this.draw()
        return
      }

      if (y < RULER) {                       // loop-marker handles
        const m = this.nearMarker(x)
        if (m) return this.startMarker(m)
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
          note: {t, note: clamp(this.snapPitch(this.yToNote(y)), 0, 127),
            dur: this.snap, vel: 0.8}}
        this.sendPreview(this.drag.note.note)   // audition while drawing
      }

      this.$refs.editRoot.style.cursor = this.cursor(this.drag.mode)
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

      if (!d) return this.hover(x, y)

      if (d.mode == 'marker') {
        const L = this.pattern.len || 1
        let frac = clamp(this.snapTo(this.xToBeat(x), e, Math.round), 0, L) / L
        if (d.port == 'start') frac = Math.min(frac, this.end)
        else frac = Math.max(frac, this.start)
        d.frac = frac
        this.draw()
        return
      }

      if (d.mode == 'key') {
        const n = this.yToNote(y)
        if (n != d.note) {
          this.sendPreview(d.note, false)
          this.sendPreview(n)
          d.note = n
          this.draw()
        }
        return
      }

      if (d.mode == 'lane') {
        d.val = this.laneVal(y)
        this.previewLane()                                     // live audio
        return this.draw()
      }

      if (d.mode == 'move') {
        d.dBeat = this.snapTo(this.xToBeat(x) - this.xToBeat(this.startX), e,
          Math.round)
        d.dNote = this.yToNote(y) - this.yToNote(this.startY)

      } else if (d.mode == 'resize') {
        d.dDur = this.xToBeat(x) - this.xToBeat(this.startX)   // raw delta
        d.free = e.altKey
        this.previewResize()                                   // live audio
      }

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
        this.sendPreview(d.note, false)
        return this.draw()
      }

      if (d.mode == 'marker') {
        const cur = d.port == 'start' ? this.start : this.end
        if (d.frac != cur)
          this.$root.command('set-value', {id: this.compID, port: d.port,
            key: 'value', start: cur, end: d.frac})
        return this.draw()
      }

      if (d.mode == 'lane') return this.commitLane(d)

      const path  = this.notesPath
      const notes = this.pattern.notes

      if (d.mode == 'create') {
        this.sendPreview(d.note.note, false)   // stop audition, then commit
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
          patch.push(['ins', [...path, i], {...n,
            t:    Math.max(0, n.t + d.dBeat),
            note: this.snapPitch(clamp(n.note + d.dNote, 0, 127), d.dNote),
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
          const note = this.snapPitch(clamp(n.note + d.dNote, 0, 127), d.dNote)
          patch.push(['set', [...path, i, 't'], t])
          patch.push(['set', [...path, i, 'note'], note])
          inv.push(['set', [...path, i, 't'], n.t])
          inv.push(['set', [...path, i, 'note'], n.note])
        }
        this.edit(patch, inv, 'move notes')

      } else if (d.mode == 'resize') {
        const patch = []
        const inv   = []
        for (const i of this.selected) {
          const n   = notes[i]
          const dur = this.resizeDur(n, d)
          if (dur == n.dur) continue
          patch.push(['set', [...path, i, 'dur'], dur])
          inv.push(['set', [...path, i, 'dur'], n.dur])
        }
        if (patch.length) this.edit(patch, inv, 'resize notes')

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


    // Only on the editor's root: on the face the component's own menu should
    // open, which is what a preview leaves alone
    onContextMenu(e) {
      e.preventDefault()
      e.stopPropagation()                    // don't open the component menu
      const hit = this.hitTest(this.px(e), this.py(e))
      if (!hit) return
      if (!this.selected.has(hit.i)) this.selected = new Set([hit.i])
      this.deleteSelected()
    },


    onKeyDown(e) {
      if (!this.expanded) return
      const k = e.key

      if (k == 'Escape') {                   // abort an in-progress drag
        if (!this.drag) return               // else let it bubble (close the view)
        e.preventDefault()
        e.stopPropagation()
        return this.cancelDrag()
      }

      if (k == 'Delete' || k == 'Backspace') {
        e.preventDefault()
        e.stopPropagation()                  // don't let the grid delete us
        return this.deleteSelected()
      }

      if (e.ctrlKey || e.metaKey) {
        if (k == 'a' || k == 'A') {
          e.preventDefault()
          e.stopPropagation()
          this.selected = new Set(this.pattern.notes.map((_, i) => i))
          return this.draw()
        }
        if (k == 'c' || k == 'C') {
          e.preventDefault()
          e.stopPropagation()
          return this.copySelection()
        }
        if (k == 'x' || k == 'X') {
          e.preventDefault()
          e.stopPropagation()
          this.copySelection()
          return this.deleteSelected()
        }
        if (k == 'v' || k == 'V') {
          e.preventDefault()
          e.stopPropagation()
          return this.paste()
        }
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
          const note = this.snapPitch(clamp(n.note + dNote, 0, 127), dNote)
          patch.push(['set', [...path, i, 'note'], note])
          inv.push(['set', [...path, i, 'note'], n.note])
        }
      }

      if (patch.length) this.edit(patch, inv, 'nudge notes')
    },


    // New duration for note n under the current resize drag: snap its end to
    // the grid (Alt = free/unsnapped), floored at MINDUR
    resizeDur(n, d) {
      if (!d.dDur) return n.dur                    // not dragged yet
      let end = n.t + n.dur + d.dDur
      if (!d.free) end = Math.round(end / this.snap) * this.snap
      return Math.max(MINDUR, end - n.t)
    },


    // Live audio while resizing: push new durations to the worker only, not
    // the undo history (committed on release)
    previewResize() {
      const d     = this.drag
      const path  = this.notesPath
      const notes = this.pattern.notes
      const patch = []
      for (const i of this.selected)
        patch.push(['set', [...path, i, 'dur'], this.resizeDur(notes[i], d)])
      if (patch.length) this.$root.engine.previewEdit(this.compID, patch, this.port)
    },


    // Restore the worker to the committed durations (cancelled resize)
    revertResize() {
      const path  = this.notesPath
      const notes = this.pattern.notes
      const patch = []
      for (const i of this.selected)
        patch.push(['set', [...path, i, 'dur'], notes[i].dur])
      if (patch.length) this.$root.engine.previewEdit(this.compID, patch, this.port)
    },


    // Copy selected notes (times normalized so the earliest sits at 0)
    copySelection() {
      if (!this.selected.size) return
      const notes = this.pattern.notes
      const sel   = [...this.selected].sort((a, b) => a - b)
      let minT = Infinity
      for (const i of sel) minT = Math.min(minT, notes[i].t)
      clipboard = sel.map(i => ({...notes[i], t: notes[i].t - minT}))
    },


    // Paste the clipboard at the playhead (snapped); selects the new notes
    paste() {
      if (!clipboard?.length) return
      const path  = this.notesPath
      const notes = this.pattern.notes
      const at    = Math.max(0,
        this.snapTo(this.playhead * this.pattern.len, null, Math.round))
      const patch = []
      const inv   = []
      const sel   = new Set()
      let i = notes.length
      for (const n of clipboard) {
        patch.push(['ins', [...path, i],
          {...n, t: at + n.t, note: this.snapPitch(n.note)}])
        sel.add(i)
        i++
      }
      for (let k = i - 1; notes.length <= k; k--) inv.push(['del', [...path, k]])
      this.edit(patch, inv, 'paste notes')
      this.selected = sel
      this.draw()
    },


    open() {this.openView()},


    // App closes the view on Escape; this only has to get in the way of that
    // while a note is being drawn, which Escape abandons instead.
    onEscKey(e) {
      if (e.key != 'Escape' || !this.drag) return
      e.preventDefault()
      this.cancelDrag()
    },


    // Abort an in-progress drag without committing (Esc, or lost capture)
    cancelDrag() {
      if (!this.drag) return
      if (this.drag.mode == 'key')    this.sendPreview(this.drag.note, false)
      if (this.drag.mode == 'create') this.sendPreview(this.drag.note.note, false)
      if (this.drag.mode == 'resize') this.revertResize()
      if (this.drag.mode == 'lane')   this.revertLane()
      this.drag = null
      const el = this.$refs.editRoot
      if (el) {
        if (this.dragId != null && el.hasPointerCapture?.(this.dragId))
          el.releasePointerCapture(this.dragId)
        el.style.cursor = ''
      }
      this.dragId = null
      this.draw()
    },


    // Pointer capture can be lost without a pointerup (e.g. element re-parented);
    // end the drag cleanly so it can't get stuck in draw mode
    onLostCapture() {if (this.drag) this.cancelDrag()},


    noteName(n) {return NOTE_NAMES[pc(n)] + (Math.floor(n / 12) - 1)},
    inScale(n) {return !this.scaleSet || this.scaleSet.has(pc(n - this.scaleRoot))},


    // Nearest in-scale pitch, only when snap-to-scale is on.  `dir` is the
    // motion that got here, searched first so a move across an off-scale row
    // advances instead of falling back to where it started.
    snapPitch(n, dir = -1) {
      if (!this.scaleLock || !this.scaleSet) return n
      const s = dir < 0 ? -1 : 1
      for (let d = 0; d < 12; d++) {
        if (this.inScale(n + s * d)) return n + s * d
        if (this.inScale(n - s * d)) return n - s * d
      }
      return n
    },


    setScale(name) {
      if (name == this.scaleName) return
      this.edit([['set', ['data', 'scale'], name]],
        [['set', ['data', 'scale'], this.scaleName]], 'set scale')
    },


    setRoot(r) {
      r = pc(r)
      if (r == this.scaleRoot) return
      this.edit([['set', ['data', 'root'], r]],
        [['set', ['data', 'root'], this.scaleRoot]], 'set root')
    },


    toggleLock() {
      this.edit([['set', ['data', 'scaleLock'], !this.scaleLock]],
        [['set', ['data', 'scaleLock'], this.scaleLock]], 'snap to scale')
    },


    // Expression lane (velocity/pressure/glide) at the bottom of the canvas
    // Grid height: the canvas less whatever the expression lane takes.  A
    // preview has no lane -- it is the editor's.
    gridH(h) {return this.v().laneOn ? h - LANEH : h},


    laneTop() {
      const c = this.$refs.editCanvas
      return c ? this.gridH(c.height) : 0
    },


    laneVal(y) {return clamp(1 - (y - this.laneTop() - 2) / (LANEH - 4), 0, 1)},


    noteField(n) {
      if (this.lane == 'vel')  return n.vel ?? 0.8
      if (this.lane == 'pres') return n.pres ?? 0
      return n.glide ?? 0
    },


    // Current lane value of note i, including any live drag preview
    laneValue(i) {
      const d = this.drag
      if (d?.mode == 'lane' && d.targets.includes(i)) return d.val
      return this.noteField(this.pattern.notes[i])
    },


    laneHit(x) {
      const notes = this.pattern.notes
      for (let i = notes.length - 1; 0 <= i; i--)
        if (this.beatToX(notes[i].t) <= x &&
            x <= this.beatToX(notes[i].t + notes[i].dur)) return i
      return -1
    },


    // Which notes a lane gesture affects: the selection, else the note under x
    laneTargets(x) {
      if (this.selected.size) return [...this.selected]
      const hit = this.laneHit(x)
      return hit < 0 ? null : [hit]
    },


    laneDefault() {return this.lane == 'vel' ? 0.8 : 0},


    startLane(x, y) {
      const targets = this.laneTargets(x)
      if (!targets) return this.draw()
      this.drag = {mode: 'lane', targets, val: this.laneVal(y)}
      this.$refs.editRoot.style.cursor = 'ns-resize'
      this.draw()
    },


    commitLane(d) {
      const path  = this.notesPath
      const notes = this.pattern.notes
      const key   = this.lane
      const patch = []
      const inv   = []
      for (const i of d.targets) {
        patch.push(['set', [...path, i, key], d.val])
        inv.push(['set', [...path, i, key], this.noteField(notes[i])])
      }
      if (patch.length) this.edit(patch, inv, 'set ' + key)
      this.draw()
    },


    // Live audio while dragging a lane value (worker only, no undo entry)
    previewLane() {
      const d     = this.drag
      const path  = this.notesPath
      const patch = d.targets.map(i => ['set', [...path, i, this.lane], d.val])
      if (patch.length) this.$root.engine.previewEdit(this.compID, patch, this.port)
    },


    // Restore the worker to committed lane values (cancelled lane drag)
    revertLane() {
      const d     = this.drag
      const path  = this.notesPath
      const notes = this.pattern.notes
      const patch = d.targets.map(
        i => ['set', [...path, i, this.lane], this.noteField(notes[i])])
      if (patch.length) this.$root.engine.previewEdit(this.compID, patch, this.port)
    },


    // Double-click a lane bar resets the param to its default
    onDblClick(e) {
      if (!this.expanded || !this.lane) return
      const x = this.px(e)
      const y = this.py(e)
      if (x < KEYW || y < this.laneTop()) return
      e.preventDefault()
      e.stopPropagation()
      const targets = this.laneTargets(x)
      if (targets) this.commitLane({targets, val: this.laneDefault()})
    },


    setChannel(c) {
      c = clamp(c, 0, 16)
      if (c == this.channel) return
      this.edit([['set', ['data', 'channel'], c]],
        [['set', ['data', 'channel'], this.channel]], 'set channel')
    },


    // Record: capture live MIDI notes against the playhead, quantized to snap
    toggleRecord() {
      const mh = this.$root.engine?.midiHandler
      if (!mh) return
      this.recording = !this.recording
      if (this.recording) mh.on('note', this.onRecMIDINote)
      else {
        mh.off('note', this.onRecMIDINote)
        this.recPending.clear()
        this.previewAllOff()
      }
    },


    qBeat(b) {return Math.round(b / this.snap) * this.snap},


    onRecMIDINote(d) {
      if (!this.recording) return
      if (this.channel && d.channel != this.channel - 1) return
      const beat = this.qBeat(this.playhead * this.pattern.len)
      if (d.on) {
        this.recPending.set(d.note, {beat, vel: d.velocity / 127})
        this.sendPreview(d.note)             // audition through our output
      } else {
        this.sendPreview(d.note, false)
        this.finishRec(d.note)
      }
    },


    finishRec(n) {
      const p = this.recPending.get(n)
      if (!p) return
      this.recPending.delete(n)
      let dur = this.qBeat(this.playhead * this.pattern.len) - p.beat
      if (dur <= 0) dur = this.snap            // note-off after a loop wrap
      const i = this.pattern.notes.length
      this.edit([['ins', [...this.notesPath, i],
        {t: p.beat, dur, note: n, vel: p.vel}]],
        [['del', [...this.notesPath, i]]], 'record note')
    },


    clearGridSelection() {this.$root.$refs.grid?.clearSelection?.()},


    noop() {},
    sendPreview(note, on = true) {
      this.$root.engine?.previewNote(this.compID, {n: note, on})
    },
    previewAllOff() {this.$root.engine?.previewNote(this.compID, {n: -1})},


    setBank(i) {
      const d = this.data
      i = clamp(i, 0, d.patterns.length - 1)
      if (i == d.pattern) return
      this.edit([['set', ['data', 'pattern'], i]],
        [['set', ['data', 'pattern'], d.pattern]], 'switch bank')
      this.selected = new Set()
    },


    addBank() {
      const d = this.data
      const i = d.patterns.length
      this.edit(
        [['ins', ['data', 'patterns', i], {len: this.pattern.len, notes: []}],
          ['set', ['data', 'pattern'], i]],
        [['set', ['data', 'pattern'], d.pattern],
          ['del', ['data', 'patterns', i]]], 'add bank')
      this.selected = new Set()
    },


    dupBank() {
      const d   = this.data
      const i   = d.patterns.length
      const src = d.patterns[d.pattern]
      const copy = {len: src.len, notes: src.notes.map(n => ({...n}))}
      this.edit(
        [['ins', ['data', 'patterns', i], copy], ['set', ['data', 'pattern'], i]],
        [['set', ['data', 'pattern'], d.pattern],
          ['del', ['data', 'patterns', i]]], 'duplicate bank')
      this.selected = new Set()
    },


    delBank() {
      const d = this.data
      if (d.patterns.length <= 1) return
      const i       = d.pattern
      const removed = d.patterns[i]
      const active  = Math.min(i, d.patterns.length - 2)
      this.edit(
        [['del', ['data', 'patterns', i]], ['set', ['data', 'pattern'], active]],
        [['ins', ['data', 'patterns', i], removed],
          ['set', ['data', 'pattern'], i]], 'delete bank')
      this.selected = new Set()
    },


    setLen(val) {
      const len = Math.max(1, Math.round(+val || 1)) * 4   // bars -> beats
      const cur = this.pattern.len
      if (len == cur) return
      const path = ['data', 'patterns', this.data.pattern, 'len']
      this.edit([['set', path, len]], [['set', path, cur]], 'set length')
    },


    // Twice as long, the current pattern copied into the new half
    double() {
      const base  = ['data', 'patterns', this.data.pattern]
      const len   = this.pattern.len
      const notes = this.pattern.notes.map(n => ({...n}))

      this.edit(
        [['set', [...base, 'len'], len * 2],
          ['set', [...base, 'notes'],
            [...notes, ...notes.map(n => ({...n, t: n.t + len}))]]],
        [['set', [...base, 'len'], len],
          ['set', [...base, 'notes'], notes]], 'double pattern')
    },


    clearPattern() {
      const notes = this.pattern.notes
      if (!notes.length) return
      const path = this.notesPath
      this.edit([['set', path, []]],
        [['set', path, notes.map(n => ({...n}))]], 'clear pattern')
      this.selected = new Set()
    },


    // Load and save both go through the library, which is also where getting a
    // file on or off the disk lives (see MediaGallery's Import/Export)
    async loadMedia(uri) {
      try {
        this.importData = MIDIFile.parse(await registry.bytes(uri))
      } catch (e) {
        return this.$root.message(`Could not read MIDI: ${e.message}`)
      }

      if (this.importData.tracks.length) this.$refs.importDlg.showModal()
      else this.$root.message('No notes in that file')
    },


    closeImport() {
      this.$refs.importDlg.close()
      this.importData = null
    },


    // A MIDI file dropped from the library (see UIView) replaces this bank --
    // a drop has nowhere to offer the import dialog's choices
    async onMediaDrop(uri) {
      try {
        const d    = this.data
        const path = ['data', 'patterns', d.pattern]
        const pat  = await midiPattern(uri)

        this.edit([['set', path, pat]],
          [['set', path, d.patterns[d.pattern]]], 'load MIDI')
        this.selected = new Set()

      } catch (e) {
        this.$root.message(`Could not load MIDI: ${e.message}`)
      }
    },


    applyImport(mode) {
      const tracks = this.importData?.tracks || []
      this.$refs.importDlg.close()
      this.importData = null
      if (!tracks.length) return

      const d    = this.data
      const path = ['data', 'patterns']

      if (mode == 'replace') {
        const notes = tracks.flatMap(t => t.notes)
        const i     = d.pattern
        this.edit([['set', [...path, i], {len: patternLen(notes), notes}]],
          [['set', [...path, i], d.patterns[i]]], 'import MIDI')

      } else if (mode == 'merge') {
        const notes = tracks.flatMap(t => t.notes)
        const i     = d.patterns.length
        this.edit(
          [['ins', [...path, i], {len: patternLen(notes), notes}],
            ['set', ['data', 'pattern'], i]],
          [['set', ['data', 'pattern'], d.pattern], ['del', [...path, i]]],
          'import MIDI')

      } else {                               // one bank per track
        const base  = d.patterns.length
        const patch = tracks.map((t, k) => ['ins', [...path, base + k],
          {len: patternLen(t.notes), notes: t.notes}])
        patch.push(['set', ['data', 'pattern'], base])
        const inv = [['set', ['data', 'pattern'], d.pattern]]
        for (let k = tracks.length - 1; 0 <= k; k--)
          inv.push(['del', [...path, base + k]])
        this.edit(patch, inv, 'import MIDI')
      }

      this.selected = new Set()
    },


    startMarker(port) {
      this.drag = {mode: 'marker', port,
        frac: port == 'start' ? this.start : this.end}
      this.$refs.editRoot.style.cursor = 'ew-resize'
      this.draw()
    },


    markerVal(port) {
      if (this.drag?.mode == 'marker' && this.drag.port == port)
        return this.drag.frac
      return port == 'start' ? this.start : this.end
    },


    // Which loop marker's handle x is over, if any
    nearMarker(x) {
      const L = this.pattern.len || 1
      if (Math.abs(x - this.beatToX(this.end * L)) <= EDGE) return 'end'
      if (Math.abs(x - this.beatToX(this.start * L)) <= EDGE) return 'start'
      return null
    },


    // Cursor and tooltip for what is under the pointer.  The roll is one canvas,
    // so the native tooltip has to follow the pointer itself.
    hover(x, y) {
      const mark = y < RULER ? this.nearMarker(x) : null
      const keys = !mark && x < KEYW && y < this.laneTop()
      const hit  = !mark && !keys ? this.hitTest(x, y) : null

      if (mark)      this.tip = mark == 'start' ? 'Loop start' : 'Loop end'
      else if (keys) this.tip = this.noteName(this.yToNote(y))
      else           this.tip = ''

      this.$refs.editRoot.style.cursor = mark ? 'ew-resize'
        : keys ? 'pointer' : hit ? (hit.edge ? 'ew-resize' : 'move')
          : 'crosshair'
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


    // Bound to the editor's root only: on the face the wheel is the grid's
    onWheel(e) {
      e.preventDefault()
      e.stopPropagation()

      if (e.ctrlKey) {
        const f = Math.exp(-e.deltaY * 0.002)
        this.pxPerBeat = clamp(this.pxPerBeat * f, 8, 200)
        this.rowH      = clamp(this.rowH * f, 6, 32)
        this.topNote   = this.clampTop(this.topNote)

      } else if (e.shiftKey)
        this.scrollX = Math.max(0, this.scrollX + e.deltaY / this.pxPerBeat)

      else this.topNote =
        this.clampTop(Math.round(this.topNote - Math.sign(e.deltaY) * 2))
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
          note = this.snapPitch(clamp(note + d.dNote, 0, 127), d.dNote)
        } else if (d.mode == 'resize') dur = this.resizeDur(n, d)
      }

      return {t, note, dur, sel}
    },


    // Clamp the top-edge note so the visible window stays within MIDI 0-127
    clampTop(top) {
      const el   = this.$refs.editCanvas
      const gh   = this.gridH(el ? el.clientHeight : 0)
      // Lowest top-edge note that keeps C-1 (note 0) flush with the bottom;
      // fractional, so the bottom row lands exactly (no partial strip)
      const min = gh / this.rowH - 1
      return clamp(top, Math.min(127, min), 127)
    },


    // Pitch span of the pattern: the note on top and how many rows it takes
    noteRange() {
      let lo = 127
      let hi = 0
      for (const n of this.pattern.notes) {
        lo = Math.min(lo, n.note)
        hi = Math.max(hi, n.note)
      }
      if (hi < lo) {                         // empty: a middle-range window
        lo = 48
        hi = 72
      }
      return {hi, rows: hi - lo + 1}
    },


    // Frame the view to all notes (the Fit button, and every time the editor
    // opens: the preview's fit is for its own, much smaller, canvas)
    fitToNotes() {
      let minB = Infinity
      let maxB = 0
      for (const n of this.pattern.notes) {
        minB = Math.min(minB, n.t)
        maxB = Math.max(maxB, n.t + n.dur)
      }
      if (maxB <= minB) {                    // empty: the whole pattern
        minB = 0
        maxB = this.pattern.len || 1
      }

      const c = this.$refs.editCanvas
      if (!c) return
      const {hi, rows} = this.noteRange()
      this.pxPerBeat = clamp((c.width - KEYW) / ((maxB - minB) * 1.1), 8, 200)
      this.rowH      = clamp((c.height - 8) / (rows + 4), 6, 32)
      this.scrollX   = Math.max(0, minB - 0.5)
      this.topNote   = this.clampTop(hi + 2)
    },


    // The face's preview: exactly the pattern's own length across the width,
    // with its notes framed vertically.  A view of its own, handed back rather
    // than written to the component -- the editor's zoom and scroll are the
    // user's, and drawing a small preview must not move them (see v()).
    fitView(w, h) {
      const {hi, rows} = this.noteRange()
      // Exactly the note rows, however thin (drawNote keeps them visible), but
      // capped so a one-note pattern isn't a single fat row.  Centered then.
      const rowH = Math.min(32, h / rows)

      return {
        laneOn:    false,                    // the expression lane is the editor's
        pxPerBeat: (w - KEYW) / (this.pattern.len || 1),
        scrollX:   0,
        rowH,
        topNote:   Math.min(127, hi + (h / rowH - rows) / 2),
      }
    },


    // Expanded, the view stays inside the pattern: at most its own length wide,
    // at most the 128 note rows tall, and never scrolled past either end
    clampView(w, h) {
      const len      = this.pattern.len || 1
      this.pxPerBeat = Math.max(this.pxPerBeat, (w - KEYW) / len)
      const span     = (w - KEYW) / this.pxPerBeat
      this.scrollX   = clamp(this.scrollX, 0, Math.max(0, len - span))
      this.rowH      = Math.max(this.rowH, this.gridH(h) / 128)
      this.topNote   = this.clampTop(this.topNote)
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


    // Rebuild the cached static scene, then paint it plus the playhead.  Runs
    // only when notes/view/scale/size change — NOT on every playhead frame.
    //
    // Both canvases, always: the preview on the component's face and, while it
    // is open, the editor in the bottom panel.  A face gone blank hides the very
    // thing being edited.
    draw() {
      this.drawOn(this.$refs.editCanvas)
      this.drawOn(this.$refs.canvas, true)
    },


    // `fit` asks for the preview: drawn against a view fitted to its own canvas,
    // so the editor's zoom neither shrinks it nor is moved by it.
    drawOn(el, fit) {
      if (!el) return
      const w = el.clientWidth
      const h = el.clientHeight
      if (!w || !h) return
      if (el.width  != w) el.width  = w
      if (el.height != h) el.height = h

      if (fit) this.vp = this.pview = this.fitView(w, h)
      else this.clampView(w, h)

      let s = this.scenes.get(el)
      if (!s) this.scenes.set(el, s = document.createElement('canvas'))
      if (s.width  != w) s.width  = w
      if (s.height != h) s.height = h

      this.renderScene(s.getContext('2d'), w, h)
      this.paintOn(el)
      this.vp = null
    },


    // Blit the cached scene, then overlay the moving playhead and lit keys.
    // Cheap enough to run every animation frame.
    paint() {
      this.paintOn(this.$refs.editCanvas)
      this.vp = this.pview
      this.paintOn(this.$refs.canvas)
      this.vp = null
    },


    paintOn(el) {
      const scene = el && this.scenes.get(el)
      if (!scene) return
      const ctx  = el.getContext('2d')
      const gh   = this.gridH(el.height)
      const rowH = this.v().rowH
      ctx.drawImage(scene, 0, 0)

      // Currently-sounding keys highlight (scene holds only the base keys)
      ctx.fillStyle = '#4a9eff'
      for (const n of this.litNotes()) {
        const y = this.noteToY(n)
        if (0 <= y + rowH && y < gh) ctx.fillRect(0, y + 0.5, KEYW - 1, rowH - 1)
      }

      if (this.playhead) {
        const x = this.beatToX(this.playhead * this.pattern.len)
        if (KEYW <= x && x <= el.width) {
          ctx.strokeStyle = '#fff'
          this.line(ctx, x, 0, x, gh)
        }
      }
    },


    renderScene(ctx, w, h) {
      const v    = this.v()
      const rowH = v.rowH
      const ppb  = v.pxPerBeat
      const pat  = this.pattern
      const gh   = this.gridH(h)               // grid height above the lane
      ctx.fillStyle = '#1e1e1e'
      ctx.fillRect(0, 0, w, h)

      // Pitch rows, top-down from the topmost visible note to C-1.  Rows off
      // the selected scale are darker: nothing can be put there.
      for (let n = Math.ceil(v.topNote); 0 <= n; n--) {
        const y = this.noteToY(n)
        if (gh <= y) break
        ctx.fillStyle = (this.inScale(n) ? ROW : ROWOFF)[isBlack(n) ? 1 : 0]
        ctx.fillRect(KEYW, y, w - KEYW, rowH)
        ctx.strokeStyle = n % 12 == 0 ? '#111' : '#191919'
        this.line(ctx, KEYW, y + rowH, w, y + rowH)
      }

      // Grid: bars (4 beats), then beats and 1/16 lines once they're wide
      // enough -- zoomed out (the preview) that leaves just the bars
      const step  = 5 <= ppb * 0.25 ? 0.25 : 5 <= ppb ? 1 : 4
      const first = Math.floor(v.scrollX / step)
      for (let i = first; ; i++) {
        const b = i * step
        const x = this.beatToX(b)
        if (w < x) break
        if (x < KEYW) continue
        const bar  = b % 4 == 0
        const beat = b % 1 == 0
        ctx.strokeStyle = bar ? '#6a6a6a' : beat ? '#4d4d4d' : '#383838'
        ctx.lineWidth   = bar ? 1 : beat ? 0.75 : 0.5
        this.line(ctx, x, 0, x, gh)
      }
      ctx.lineWidth = 1

      // Loop markers (draggable + modulatable via the start/end inputs)
      this.drawMarker(ctx, w, gh, this.markerVal('start') * pat.len, '#2ecc71')
      this.drawMarker(ctx, w, gh, this.markerVal('end') * pat.len, '#e74c3c')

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
            note: this.snapPitch(clamp(n.note + this.drag.dNote, 0, 127),
              this.drag.dNote),
            dur:  n.dur,
            sel:  true,
          })
        }

      // Marquee.  Its corners are in the editor's own pixels, so it means
      // nothing on the preview.
      if (!this.vp && this.drag?.mode == 'marquee') {
        const d  = this.drag
        const rx = Math.min(d.x0, d.x1)
        const ry = Math.min(d.y0, d.y1)
        ctx.fillStyle   = 'rgba(74, 158, 255, 0.15)'
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)'
        ctx.fillRect(rx, ry, Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0))
        ctx.strokeRect(rx, ry, Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0))
      }

      this.drawKeys(ctx, gh)
      if (v.laneOn) this.drawLane(ctx, w, h)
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
      const nh = Math.max(1, rowH - 2)       // the preview's rows can be thin

      // Off the selected scale (imported notes, or a scale changed under them)
      ctx.fillStyle = (this.inScale(r.note) ? NOTECOL : NOTEOFF)[r.sel ? 1 : 0]
      ctx.fillRect(xx, y + 1, x + nw - xx, nh)
      if (2 < nh) {
        ctx.strokeStyle = r.sel ? '#fff' : '#1a4a80'
        ctx.strokeRect(xx + 0.5, y + 1.5, x + nw - xx - 1, nh - 1)
      }
    },


    drawKeys(ctx, h) {
      const rowH  = this.v().rowH
      const scale = this.scaleSet

      ctx.fillStyle    = '#000'
      ctx.fillRect(0, 0, KEYW, h)
      ctx.textBaseline = 'middle'

      for (let n = Math.ceil(this.v().topNote); 0 <= n; n--) {
        const y = this.noteToY(n)
        if (h <= y) break
        ctx.fillStyle = isBlack(n) ? '#1a1a1a' : '#e6e6e6'
        ctx.fillRect(0, y + 0.5, KEYW - 1, rowH - 1)

        // Scale marker: gold on the root, green on other in-scale keys
        if (scale && this.inScale(n)) {
          ctx.fillStyle = pc(n - this.scaleRoot) == 0 ? '#ffd24a' : '#2ecc71'
          ctx.fillRect(KEYW - 5, y + 1.5, 3, rowH - 2)
        }

        if (rowH >= 8) {
          ctx.fillStyle = isBlack(n) ? '#999' : '#555'
          ctx.font      = '8px sans-serif'
          ctx.fillText(this.noteName(n), 4, y + rowH / 2)
        }
      }

      ctx.textBaseline = 'alphabetic'
      ctx.strokeStyle  = '#000'
      this.line(ctx, KEYW, 0, KEYW, h)
    },


    // Bottom lane: one draggable bar per note for the selected expression param
    drawLane(ctx, w, h) {
      const top = h - LANEH
      ctx.fillStyle = '#181818'
      ctx.fillRect(0, top, w, LANEH)
      ctx.strokeStyle = '#000'
      this.line(ctx, 0, top, w, top)

      ctx.fillStyle = '#666'
      ctx.font      = '8px sans-serif'
      ctx.fillText(this.lane, 3, top + 9)

      const notes  = this.pattern.notes
      const base   = h - 2
      const ppb    = this.v().pxPerBeat
      const hasSel = 0 < this.selected.size

      for (let i = 0; i < notes.length; i++) {
        const n  = notes[i]
        const x  = this.beatToX(n.t)
        const nw = Math.max(3, n.dur * ppb)
        if (x + nw < KEYW || w < x) continue
        const bx  = Math.max(KEYW, x)
        const bw  = x + nw - bx
        const bh  = this.laneValue(i) * (LANEH - 4)
        const sel = this.selected.has(i)

        // With a selection, non-selected bars fade so the target stands out
        ctx.globalAlpha = hasSel && !sel ? 0.2 : 0.8
        ctx.fillStyle   = sel ? '#7ab8ff' : '#4a9eff'
        ctx.fillRect(bx, base - bh, bw, bh)
        ctx.globalAlpha = 1
        ctx.fillStyle   = sel ? '#cfe6ff' : '#6aa8e0'
        ctx.fillRect(bx, base - bh, bw, 2)   // cap for readability
      }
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
//- The gallery goes on the body: left inline it would be a second root, and so
//- a direct child of the UI cell.
//- No audition: a MIDI file has to be asked how its tracks map onto banks (see
//- the import dialog below), so there is no one thing to preview
teleport(to="body")
  MediaGallery(v-if="browsing", :kind="mediaKind", @pick="onPickMedia",
    @close="onCloseBrowser")

  //- How a MIDI file's tracks map onto banks.  Modal, so it lives here rather
  //- than in the editor's own layout -- and so it is there for a drop on the
  //- face, with no editor open.
  dialog.pr-import(ref="importDlg", @cancel.prevent="closeImport",
    @pointerdown.stop="noop")
    .pr-import-body
      p Import {{importData ? importData.tracks.length : 0}} MIDI track(s) into:
      button(@click="applyImport('bank')") One bank per track
      button(@click="applyImport('merge')") One new merged bank
      button(@click="applyImport('replace')") Replace current bank
      button.pr-cancel(@click="closeImport") Cancel

//- The preview on the component's face.  It stays there while the editor is
//- open -- a face gone blank hides the very thing being edited -- drawn against
//- its own fitted view, so neither one's zoom moves the other (see fitView).
.piano-roll(v-bind="$attrs", title="Click to edit",
  @pointerdown="onPreviewDown")
  canvas(ref="canvas")

//- ...and the editor, in the bottom panel (see panelView.js)
teleport(v-if="expanded", :to="viewSlot")
  .piano-roll.pr-expanded(
    ref="editRoot",
    :title="tip",
    tabindex="0",
    @pointerdown="onPointerDown",
    @pointermove="onPointerMove",
    @pointerup="onPointerUp",
    @pointercancel="onPointerUp",
    @lostpointercapture="onLostCapture",
    @dblclick="onDblClick",
    @contextmenu="onContextMenu",
    @keydown="onKeyDown"
  )
    .pr-toolbar(@pointerdown.stop="noop", @wheel.stop="noop")
      button(@click="toggleRecord", :class="{'pr-rec': recording}",
        title="Record live MIDI") ●
      select.pr-sel(:value="channel", @change="setChannel(+$event.target.value)",
        title="MIDI channel")
        option(value="0") Omni
        option(v-for="c in 16", :value="c") Ch{{c}}
      span.pr-sep
      button(@click="setBank(data.pattern - 1)", title="Previous bank") ‹
      span.pr-bank {{bankLabel}}
      button(@click="setBank(data.pattern + 1)", title="Next bank") ›
      button(@click="addBank", title="Add bank") +
      button(@click="dupBank", title="Duplicate bank") ⧉
      button(@click="delBank", title="Delete bank") ✕
      span.pr-len(title="Pattern length (bars)")
        | Bars
        input.pr-bars(type="number", min="1", :value="bars",
          @change="setLen($event.target.value)", @keydown.stop="noop")
      button(@click="double", title="Double the length, pattern and all") ×2
      select.pr-sel(v-if="comp.inputs.play", :value="comp.inputs.play.value",
        title="What a gate edge starts",
        @change="setValue('play', $event.target.value)")
        option(v-for="m in comp.inputs.play.choices", :value="m") {{m}}
      span.pr-sep
      select.pr-sel(:value="scaleRoot",
        @change="setRoot(+$event.target.value)", title="Scale root")
        option(v-for="(nm, i) in noteNames", :value="i") {{nm}}
      select.pr-sel(:value="scaleName",
        @change="setScale($event.target.value)", title="Scale")
        option(v-for="nm in scaleNames", :value="nm") {{nm}}
      button(@click="toggleLock", :class="{'pr-on': scaleLock}",
        title="Snap notes to scale") 🔒
      select.pr-sel(:value="lane", @change="lane = $event.target.value",
        title="Edit lane")
        option(value="") Lane
        option(value="vel") Vel
        option(value="pres") Press
        option(value="glide") Glide
      select.pr-sel(:value="snap", @change="snap = +$event.target.value",
        title="Snap step")
        option(:value="1") 1/4
        option(:value="0.5") 1/8
        option(:value="0.25") 1/16
        option(:value="0.125") 1/32
        option(:value="0.0625") 1/64
      span.pr-sep
      button(@click="fitToNotes", title="Fit view") Fit
      //- The library pair and the eraser act on the whole pattern, so they sit
      //- at the far end, away from what is being edited
      .pr-tools
        i.fa.fa-folder-open(@click="browsing = true",
          title="Browse the library")
        i.fa.fa-floppy-o(@click="saveToLibrary", title="Save to the library")
        i.fa.fa-eraser(@click="clearPattern", title="Clear the pattern")
    canvas(ref="editCanvas")
</template>


<style lang="stylus">
.piano-roll
  display flex
  flex-direction column
  flex 1
  min-height 0
  overflow hidden
  background #1e1e1e
  outline none
  touch-action none

  // In the panel it just fills the tab; the panel does the rest
  &.pr-expanded
    width 100%
    height 100%

    // Expanded, the pointer handlers set the cursor on the root instead
    canvas
      cursor inherit

  .pr-toolbar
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

      &.pr-on
        color #fff
        background #3a5a8a
        border-color #5a7aaa

      &.pr-rec
        color #fff
        background #a33
        border-color #c55

    select.pr-sel
      font-size 10px
      line-height 1
      color #ccc
      background #333
      border 1px solid #555
      border-radius 3px

    .pr-len
      display flex
      align-items center
      gap 3px
      font-size 10px
      color #ccc

      input.pr-bars
        width 3em
        font-size 10px
        color #ccc
        background #333
        border 1px solid #555
        border-radius 3px
      cursor pointer

    .pr-bank
      font-size 10px
      color #ccc
      min-width 30px
      text-align center

    .pr-sep
      width 1px
      height 12px
      margin 0 3px
      background #444

    // The pattern-wide actions, pushed to the far end
    .pr-tools
      display flex
      gap 8px
      margin-left auto
      padding-left 8px

      i
        color #9cf
        cursor pointer

        &:hover
          color #fff

  canvas
    flex 1
    min-height 0
    width 100%
    height 100%
    display block
    cursor pointer                  // on the face it is a preview: click to edit


// The MIDI import dialog, on the body (see the template)
.pr-import
  padding 0
  color #e0e0e0
  background #2e2e2e
  border 1px solid #3a3a3a

  &::backdrop
    background rgba(0, 0, 0, 0.4)

  .pr-import-body
    display flex
    flex-direction column
    gap 6px
    padding 16px
    min-width 200px

    p
      margin 0 0 4px 0
      font-size 12px

    button
      font-size 12px
      padding 6px 10px
      text-align left
      color #e0e0e0
      background #3a3a3a
      border none
      border-radius 4px
      cursor pointer

      &:hover
        background #4a4a4a

    .pr-cancel
      text-align center
      margin-top 4px
</style>
