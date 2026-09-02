import {NOTE_NAMES, SCALES} from '../engine/note.js'
import {elData}   from '../components/uiElement.js'
import {barBeats} from '../engine/transport.js'

// What the thumbnail and the editor share: the pattern, the scale, the view
// mapping and the whole rendering of a piano roll onto a canvas.  The face
// element (ui/PianoRoll.vue) is a fitted preview of it; the editor
// (components/PianoRollEditor.vue) is the same picture at the user's own zoom,
// with the gestures on top -- so the drag-dependent pieces are hooks the editor
// overrides (noteRect, markerVal, drawOverlays, drawLane) and the mixin's own
// answers are the still ones.
//
// A host provides: `comp`, `compID`, `config` and a `ui` entry (prop or
// computed), the elemLeaf mixin (start/end read the leaf), and -- if it edits --
// `editing: true` plus the view fields (pxPerBeat, rowH, scrollX, topNote) and
// clampView.  A non-editor is fitted to its box on every draw instead.

export const KEYW   = 44                     // key column width (px)
export const EDGE   = 6                      // resize/marker handle width (px)
export const RULER  = 10                     // loop-marker handle strip (px)
export const LANEH  = 64                     // velocity/pressure/glide lane (px)
export const MINDUR = 1 / 64                 // shortest note (beats); Alt-resize

const BLACK   = [1, 3, 6, 8, 10]
const ROW     = ['#2a2a2a', '#232323']       // grid row fill: white, black
const ROWOFF  = ['#171717', '#131313']       // ... off the selected scale
const NOTECOL = ['#4a9eff', '#7ab8ff']       // note fill: plain, selected
const NOTEOFF = ['#2d5c8a', '#4e7cad']       // ... off the selected scale

export const isBlack = n => BLACK.includes(((n % 12) + 12) % 12)
export const clamp   = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
export const pc      = n => ((n % 12) + 12) % 12   // pitch class


export default {
  data() {return {playhead: 0}},             // 0-1 within pattern


  // Neither is reactive: the canvas is drawn imperatively.
  //  - scene:  the cached scene, blitted every animation frame
  //  - fitted: the thumbnail's own view, rebuilt on every draw (see v())
  created() {
    this.scene  = null
    this.fitted = null
  },


  computed: {
    data() {return elData(this.comp, this.ui)},

    pattern() {
      const d = this.data
      return d.patterns[d.pattern]
    },


    start() {return this.leaf.inputs.start?.value ?? 0},
    end()   {return this.leaf.inputs.end?.value ?? 1},

    // The editor says otherwise; everything else is a fitted preview
    editing() {return false},
    laneOn()  {return false},
    rulerH()  {return 0},      // the editor's numbered bar ruler; none here

    // Folded, only the pitch rows holding notes are drawn (the editor's; a
    // thumbnail is already fitted to the notes).  Highest first: row 0 is the
    // top of the grid.
    foldRows() {return null},

    foldIndex() {
      return this.foldRows &&
        new Map(this.foldRows.map((n, i) => [n, i]))
    },

    barBeats() {return barBeats(this.$root.timeSig)},

    noteNames() {return NOTE_NAMES},
    scaleName() {return this.data.scale ?? 'Chromatic'},
    scaleRoot() {return this.data.root ?? 0},
    scaleLock() {return this.data.scaleLock ?? true},

    scaleSet() {
      if (this.scaleName == 'Chromatic') return null
      return new Set(SCALES[this.scaleName] || [])
    },
  },


  watch: {
    data: {handler() {this.draw()}, deep: true},
    playhead() {this.paint()},         // per-frame: blit cache + playhead
    // Port values land on the graph only when the worker echoes the command
    // back, so the markers have to be redrawn then, not on release
    start() {this.draw()},
    end()   {this.draw()},
    barBeats() {this.draw()},
  },


  mounted() {
    if (this.config?._index != undefined)
      this.$root.engine.addMsgListener(this.config._index, this.onPlayhead)

    this.draw()
  },


  unmounted() {
    if (this.config?._index != undefined)
      this.$root.engine.removeMsgListener(this.config._index, this.onPlayhead)
  },


  methods: {
    onPlayhead(msg) {this.playhead = msg.data},


    // The view the canvas is drawn against.  A thumbnail is fitted to its own
    // box on every draw, so the zoom of an editor open on the same pattern
    // neither shrinks it nor is moved by it; an editor keeps the view the user
    // put it in (see draw).
    v() {return this.fitted ?? this},


    // Coordinate mapping.  The grid hangs below the ruler; folded, a pitch is
    // where its ROW is, and a pitch with no row is nowhere (NaN draws nothing).
    beatToX(b) {const v = this.v(); return KEYW + (b - v.scrollX) * v.pxPerBeat},

    noteToY(n) {
      const v = this.v()
      const f = this.foldIndex
      if (!f) return this.rulerH + (v.topNote - n) * v.rowH
      const i = f.get(n)
      return i == undefined ? NaN
        : this.rulerH + (i - (this.foldTop ?? 0)) * v.rowH
    },

    // The other way round is only ever asked by the pointer, which is the
    // editor's, so these two read the editor's own fields
    xToBeat(x) {return this.scrollX + (x - KEYW) / this.pxPerBeat},

    yToNote(y) {
      const fold = this.foldRows
      if (!fold) return Math.ceil(this.topNote - (y - this.rulerH) / this.rowH)
      const i = Math.floor((y - this.rulerH) / this.rowH) + (this.foldTop ?? 0)
      return fold[clamp(i, 0, fold.length - 1)]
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


    // Grid height: the canvas less whatever the expression lane takes
    gridH(h) {return this.v().laneOn ? h - LANEH : h},


    laneTop() {
      const c = this.$refs.canvas
      return c ? this.gridH(c.height) : 0
    },


    noteName(n) {return NOTE_NAMES[pc(n)] + (Math.floor(n / 12) - 1)},
    inScale(n) {return !this.scaleSet || this.scaleSet.has(pc(n - this.scaleRoot))},


    // The editor answers with the live drag value while a marker is held
    markerVal(port) {return port == 'start' ? this.start : this.end},


    // Display geometry of note i; the editor's applies the drag transform
    noteRect(i) {
      const {t, note, dur, vel, chance} = this.pattern.notes[i]
      return {t, note, dur, vel, chance, sel: false}
    },


    // The pitch rows on screen, top down: every row from the top edge, or --
    // folded -- the rows that hold notes (see foldRows)
    visibleRows(gh) {
      const v    = this.v()
      const out  = []
      const fold = this.foldRows

      if (fold) {
        for (let i = this.foldTop ?? 0; i < fold.length; i++) {
          const y = this.rulerH + (i - (this.foldTop ?? 0)) * v.rowH
          if (gh <= y) break
          out.push({n: fold[i], y})
        }
      } else for (let n = Math.ceil(v.topNote); 0 <= n; n--) {
        const y = this.noteToY(n)
        if (gh <= y) break
        out.push({n, y})
      }

      return out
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


    // A fitted view: exactly the pattern's own length across the width, with
    // its notes framed vertically.  Handed back rather than written to the
    // component -- an editor's zoom and scroll are the user's, and drawing a
    // small preview must not move them (see v()).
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


    // Rebuild the cached static scene, then paint it plus the playhead.  Runs
    // only when notes/view/scale/size change -- NOT on every playhead frame.
    draw() {
      const el = this.$refs.canvas
      if (!el) return

      const w = el.clientWidth
      const h = el.clientHeight
      if (!w || !h) return
      if (el.width  != w) el.width  = w
      if (el.height != h) el.height = h

      // A thumbnail is fitted to its own box every time; an editor keeps the
      // view the user put it in, clamped to what is still reachable.
      if (this.editing) {this.fitted = null; this.clampView(w, h)}
      else this.fitted = this.fitView(w, h)

      let sc = this.scene
      if (!sc) sc = this.scene = document.createElement('canvas')
      if (sc.width  != w) sc.width  = w
      if (sc.height != h) sc.height = h

      this.renderScene(sc.getContext('2d'), w, h)
      this.paint()
    },


    // Blit the cached scene, then overlay the moving playhead and lit keys.
    // Cheap enough to run every animation frame.
    paint() {this.paintOn(this.$refs.canvas)},


    paintOn(el) {
      const scene = el && this.scene
      if (!scene) return
      const ctx  = el.getContext('2d')
      const gh   = this.gridH(el.height)
      const rowH = this.v().rowH
      ctx.drawImage(scene, 0, 0)

      // Currently-sounding keys highlight (scene holds only the base keys)
      ctx.fillStyle = '#4a9eff'
      for (const n of this.litNotes()) {
        const y = this.noteToY(n)
        if (this.rulerH <= y + rowH && y < gh)
          ctx.fillRect(0, y + 0.5, KEYW - 1, rowH - 1)
      }

      if (this.playhead) {
        const x = this.beatToX(this.playhead * this.pattern.len)
        if (KEYW <= x && x <= el.width) {
          ctx.strokeStyle = '#fff'
          this.line(ctx, x, this.rulerH, x, gh)
        }
      }
    },


    renderScene(ctx, w, h) {
      const v    = this.v()
      const rowH = v.rowH
      const ppb  = v.pxPerBeat
      const pat  = this.pattern
      const gh   = this.gridH(h)             // grid height above the lane
      ctx.fillStyle = '#1e1e1e'
      ctx.fillRect(0, 0, w, h)

      // Pitch rows, top-down.  Rows off the selected scale are darker: nothing
      // can be put there.
      for (const {n, y} of this.visibleRows(gh)) {
        ctx.fillStyle = (this.inScale(n) ? ROW : ROWOFF)[isBlack(n) ? 1 : 0]
        ctx.fillRect(KEYW, y, w - KEYW, rowH)
        ctx.strokeStyle = n % 12 == 0 ? '#111' : '#191919'
        this.line(ctx, KEYW, y + rowH, w, y + rowH)
      }

      // Grid: bars, then beats and 1/16 lines once they're wide enough --
      // zoomed out (the preview) that leaves just the bars
      const bb    = this.barBeats
      const step  = 5 <= ppb * 0.25 ? 0.25 : 5 <= ppb ? 1 : bb
      const first = Math.floor(v.scrollX / step)
      for (let i = first; ; i++) {
        const b = i * step
        const x = this.beatToX(b)
        if (w < x) break
        if (x < KEYW) continue
        const bar  = b % bb == 0
        const beat = b % 1 == 0
        ctx.strokeStyle = bar ? '#6a6a6a' : beat ? '#4d4d4d' : '#383838'
        ctx.lineWidth   = bar ? 1 : beat ? 0.75 : 0.5
        this.line(ctx, x, this.rulerH, x, gh)
      }
      ctx.lineWidth = 1

      this.drawRuler(ctx, w)

      // Loop markers (draggable + modulatable via the start/end inputs)
      this.drawMarker(ctx, w, gh, this.markerVal('start') * pat.len, '#2ecc71')
      this.drawMarker(ctx, w, gh, this.markerVal('end') * pat.len, '#e74c3c')

      // Notes
      for (let i = 0; i < pat.notes.length; i++) this.drawNote(ctx, w, rowH,
        ppb, this.noteRect(i))

      // The editor's drag feedback: create preview, ghost copies, marquee
      this.drawOverlays?.(ctx, w, rowH, ppb)

      this.drawKeys(ctx, gh)
      if (v.laneOn) this.drawLane(ctx, w, h)
    },


    // The editor's numbered bar strip.  A thumbnail has none (rulerH 0): at
    // its size the numbers would be soup, and the markers say enough.
    drawRuler(ctx, w) {
      const rh = this.rulerH
      if (!rh) return
      const v  = this.v()
      const bb = this.barBeats

      ctx.fillStyle = '#141414'
      ctx.fillRect(0, 0, w, rh)
      ctx.strokeStyle = '#333'
      this.line(ctx, 0, rh - 0.5, w, rh - 0.5)

      ctx.fillStyle = '#888'
      ctx.font      = '9px sans-serif'
      for (let bar = Math.floor(v.scrollX / bb); ; bar++) {
        const x = this.beatToX(bar * bb)
        if (w < x) break
        if (x < KEYW) continue
        ctx.strokeStyle = '#333'
        this.line(ctx, x, 0, x, rh)
        ctx.fillText(bar + 1, x + 4, rh - 5)
      }
    },


    drawMarker(ctx, w, h, beat, color) {
      const x = this.beatToX(beat)
      if (x < KEYW || w < x) return
      ctx.strokeStyle = color
      ctx.lineWidth   = 1.5
      this.line(ctx, x, this.rulerH, x, h)
      ctx.lineWidth   = 1
      ctx.fillStyle   = color
      ctx.fillRect(x - 3, 0, 6, this.rulerH || RULER)
    },


    drawNote(ctx, w, rowH, ppb, r) {
      const x  = this.beatToX(r.t)
      const nw = r.dur * ppb
      if (x + nw < KEYW || w < x) return
      const y  = this.noteToY(r.note)
      if (Number.isNaN(y)) return            // folded away
      const xx = Math.max(KEYW, x)
      const nh = Math.max(1, rowH - 2)       // the preview's rows can be thin

      // Velocity is the brightness, so the mix reads without opening the lane
      ctx.globalAlpha = 0.35 + 0.65 * (r.vel ?? 0.8)
      // Off the selected scale (imported notes, or a scale changed under them)
      ctx.fillStyle = (this.inScale(r.note) ? NOTECOL : NOTEOFF)[r.sel ? 1 : 0]
      ctx.fillRect(xx, y + 1, x + nw - xx, nh)
      ctx.globalAlpha = 1
      if (2 < nh) {
        // A note that may not sound is drawn broken.  Not by its alpha, which
        // already says how hard it was struck (see the fill above).
        const may = (r.chance ?? 1) < 1
        if (may) ctx.setLineDash([3, 2])
        ctx.strokeStyle = r.sel ? '#fff' : may ? '#6fa8dc' : '#1a4a80'
        ctx.strokeRect(xx + 0.5, y + 1.5, x + nw - xx - 1, nh - 1)
        if (may) ctx.setLineDash([])
      }
    },


    drawKeys(ctx, h) {
      const rowH  = this.v().rowH
      const scale = this.scaleSet

      ctx.fillStyle    = '#000'
      ctx.fillRect(0, 0, KEYW, h)
      ctx.textBaseline = 'middle'

      for (const {n, y} of this.visibleRows(h)) {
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


    line(ctx, x0, y0, x1, y1) {
      ctx.beginPath()
      ctx.moveTo(x0, y0)
      ctx.lineTo(x1, y1)
      ctx.stroke()
    },
  },
}
