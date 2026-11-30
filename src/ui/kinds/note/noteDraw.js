// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {NOTE_NAMES, SCALES} from '../../../engine/note.js'
import {elData, elValue, elDataPath} from '../../../components/uiElement.js'
import {barBeats} from '../../../engine/transport.js'
import stateSub   from '../../stateSub.js'
import prefs      from '../../editor/prefs.js'
import banks      from '../../banks.js'
import T          from '../../theme.js'
import {NoteKind} from '../../../engine/kinds/NoteKind.js'
import {paintTimeGrid} from '../../editor/chrome.js'
import {paintEvent} from '../seq/SeqUI.js'
import {paintNote}  from './NoteUI.js'
import {PHOSPHOR}  from '../../voiceColor.js'
import {SB}        from '../../editor/ScrollBars.js'
import {fitCanvas, Scene, snapPx, rescaling} from '../../Canvas.js'

// What the thumbnail and the editor share: the pattern, the scale, the view
// mapping and the whole rendering of a piano roll onto a canvas.  The face
// element (ui/kinds/note/NoteFace.vue) is a fitted preview of it; the editor
// (ui/kinds/note/NoteEditor.vue) is the same picture at the user's own zoom,
// with the gestures on top -- so the drag-dependent pieces are hooks the editor
// overrides (noteRect, loopNow, loopHover, drawOverlays, drawExpr) and the
// mixin's own answers are the still ones.
//
// A host provides: `comp`, `compID`, `config` and a `ui` entry (prop or
// computed), the elemLeaf mixin, and -- if it edits --
// `editing: true` plus the view fields (pxPerBeat, rowH, scrollX, topNote) and
// the editor base, which rescales, clamps and draws the ruler and the loop (see
// ui/editor/editorBase.js).  A non-editor is fitted to its box on every draw
// instead.

export const KEYW   = 44                     // key column width (px)
const KEYFONT       = '8px sans-serif'       // a key's name
const KEYX          = 4                      // ...where it starts
const MARKW         = 6                      // ...and the scale marker after
export const EXPRH  = 64                     // the expression row (px)


const BLACK   = [1, 3, 6, 8, 10]
const ROW     = [T.rowWhite, T.rowBlack]        // grid row fill: white, black
const ROWOFF  = [T.rowWhiteOff, T.rowBlackOff]  // ... off the selected scale

export const isBlack = n => BLACK.includes(((n % 12) + 12) % 12)
export const clamp   = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
export const pc      = n => ((n % 12) + 12) % 12   // pitch class

const noteName = n => NOTE_NAMES[pc(n)] + (Math.floor(n / 12) - 1)


// The face's key column: just wide enough for the widest key name, measured
// in the font it is drawn in, and the scale marker beside it.  Once, lazily:
// the answer is the font's, and it takes a canvas to ask.
let faceKeyW = 0

function faceKeys() {
  if (faceKeyW) return faceKeyW

  const ctx = document.createElement('canvas').getContext('2d')
  ctx.font  = KEYFONT
  let w = 0
  for (let n = 0; n < 128; n++)
    w = Math.max(w, ctx.measureText(noteName(n)).width)

  return faceKeyW = Math.ceil(KEYX + w + MARKW)
}


export default {
  mixins: [stateSub, prefs, banks, rescaling()],    // the playhead push (see onMessage)
  prefsKind: 'note',
  // Beats into the pattern, and the bank it is in: -1 where nothing says
  data() {return {playhead: 0, playBank: -1}},


  // None of them reactive: the canvas is drawn imperatively.
  //  - scene:  the cached scene, blitted every animation frame
  //  - fitted: the thumbnail's own view, rebuilt on every draw (see v())
  //  - cw, ch, scale: the canvas in CSS px, and its bitmap's (see draw)
  created() {
    this.scene   = new Scene
    this.fitted  = null
    this.cw = this.ch = 0
    this.vw = this.vh = 0            // ...less the scrollbars (see draw)
    this.scale   = 1
  },


  computed: {
    data() {return elData(this.comp, this.ui)},

    // What the element names: a Piano Roll's banks of patterns, or one pattern
    // a host opened this on -- a Lanes note CLIP is one, which is how the same
    // roll edits a Piano Roll's pattern and a clip on a lane without knowing
    // the difference (see docs/Lanes.md, ui/panels/Lanes.vue).
    doc() {return elValue(this.comp, this.ui)},

    // Whether it owns a list of patterns, its banks.  A clip IS a pattern, with
    // no bank to switch to; everything that reads `banks` is only reachable
    // when this is true.  Without it the bank readout alone crashed the whole panel
    // the moment a note clip was opened (Joseph, 2026-09-20).
    banked() {return Array.isArray(this.doc?.banks)},

    // ...which are its banks (see ui/banks.js)
    bag()      {return this.doc},
    at()       {return elDataPath(this.comp, this.ui)},

    // Which bank is drawn: in the editor the one on show, on a face the one
    // PLAYING where `bank` is wired (see docs/Face_Banks.md)
    drawn() {
      const p = this.playBank
      return this.editing || !this.doc?.banks?.[p] ? this.doc?.bank ?? 0
        : p
    },

    // Where the pattern being drawn LIVES, as a path into config.data: that
    // bank where there are banks, the one it was opened on where not
    patPath() {
      const at = elDataPath(this.comp, this.ui)
      return this.banked ? [...at, 'banks', this.drawn] : at
    },


    pattern() {
      const d = this.doc
      return (this.banked ? d.banks[this.drawn] : d) ??
        {notes: [], play: {from: 0, bars: 4}}
    },


    // What plays, in BEATS -- the unit a note's `t` is in and so the unit this
    // whole view lays out in: the pattern's own loop, whether the pattern is a
    // Piano Roll's or a clip's on a lane (see NoteKind).
    loop() {
      const {from, len} = NoteKind.loop(this.pattern, this.barBeats)
      return {from, to: from + len}
    },


    // ...and how far the content reaches: to the loop's end or the last note's,
    // whichever is later.  Notes outside the loop are still the pattern's.
    extent() {
      let end = this.loop.to
      for (const n of this.pattern.notes) end = Math.max(end, n.t + n.dur)
      return end
    },

    // The editor says otherwise; everything else is a fitted preview
    editing() {return false},

    // Whether what it draws has PITCH.  A sequence's events have none: one
    // row as tall as the grid, an event as tall as it is struck hard, and no
    // keys beside it (see ui/kinds/seq/SeqEditor.js, SeqFace.js) -- and no
    // vertical bar, one row being all there is to see
    pitched()  {return true},
    crossBar() {return this.pitched},
    exprOn()  {return false},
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

    // The key column: the editor's has room to spare, and the face's is just
    // wide enough to name the keys
    keyW() {return this.editing ? KEYW : this.pitched ? faceKeys() : 0},

    // The grid an edit lands on, which is also the grid that is DRAWN: a line
    // behind the notes that a note cannot land on is a lie.  Here rather than
    // on the editor because the picture is drawn from it (see renderScene).
    snap() {return this.prefs.snap ?? 0.25},
    snapOn() {return this.prefs.snapOn ?? true},   // ...and whether it does

    noteNames() {return NOTE_NAMES},
    scaleName() {return this.prefs.scale ?? 'Chromatic'},
    scaleRoot() {return this.prefs.root ?? 0},
    scaleLock() {return this.prefs.scaleLock ?? true},

    scaleSet() {
      if (this.scaleName == 'Chromatic') return null
      return new Set(SCALES[this.scaleName] || [])
    },
  },


  watch: {
    data: {handler() {this.draw()}, deep: true},
    playhead() {this.paint()},         // per-frame: blit cache + playhead
    barBeats() {this.draw()},
  },


  mounted() {this.draw()},


  methods: {
    // A bank added: an empty pattern as long as the one on show plays
    newBank() {
      return {notes: [], play: {from: 0,
        bars: (this.loop.to - this.loop.from) / this.barBeats}}
    },


    // `[head, bank]` from a Piano Roll or a Beat Seq (see PianoRoll.update)
    onMessage(msg) {
      this.playhead = msg.data[0]
      this.playBank = msg.data[1]
    },


    // The view the canvas is drawn against.  A thumbnail is fitted to its own
    // box on every draw, so the zoom of an editor open on the same pattern
    // neither shrinks it nor is moved by it; an editor keeps the view the user
    // put it in (see draw).
    v() {return this.fitted ?? this},


    // Coordinate mapping.  The grid hangs below the ruler; folded, a pitch is
    // where its ROW is, and a pitch with no row is nowhere (NaN draws nothing).
    //
    // The SCROLL is on a whole bitmap pixel, what it shifts everything by: by a
    // fraction, what is drawn on a whole pixel and what is not move apart as
    // the roll goes by (see ui/Canvas.snapPx)
    beatToX(b) {
      const v = this.v()
      return this.keyW + b * v.pxPerBeat - this.panX()
    },

    noteToY(n) {
      if (!this.pitched) return this.rulerH
      const v = this.v()
      const f = this.foldIndex
      if (!f) return this.rulerH + this.panY() - n * v.rowH
      const i = f.get(n)
      return i == undefined ? NaN
        : this.rulerH + (i - (this.foldTop ?? 0)) * v.rowH
    },

    // The other way round is only ever asked by the pointer, which is the
    // editor's, so these two read the editor's own fields
    xToBeat(x) {return (x - this.keyW + this.panX()) / this.pxPerBeat},

    yToNote(y) {
      if (!this.pitched) return 0
      const fold = this.foldRows
      if (!fold) return Math.ceil(this.yToNoteF(y))
      const i = Math.floor((y - this.rulerH) / this.rowH) + (this.foldTop ?? 0)
      return fold[clamp(i, 0, fold.length - 1)]
    },


    // ...and the same two unrounded, which is what a zoom anchors on: the row
    // a press landed IN is an integer, but the point the pointer is holding
    // still is somewhere inside it, and rounding it makes the view creep
    yToNoteF(y) {return (this.panY() - y + this.rulerH) / this.rowH},
    yToRowF(y) {return (this.foldTop ?? 0) + (y - this.rulerH) / this.rowH},


    // ...and the two offsets, in px (see beatToX)
    panX() {const v = this.v(); return snapPx(v.scrollX * v.pxPerBeat, this.scale)},
    panY() {const v = this.v(); return snapPx(v.topNote * v.rowH, this.scale)},


    // Map client coords to the CSS px everything is drawn in.  The grid may be
    // CSS-scaled (pan/zoom), so the displayed rect differs from the canvas.
    px(e) {
      const r = this.$refs.canvas.getBoundingClientRect()
      return (e.clientX - r.left) * (this.cw / r.width)
    },


    py(e) {
      const r = this.$refs.canvas.getBoundingClientRect()
      return (e.clientY - r.top) * (this.ch / r.height)
    },


    // Grid height: the canvas less whatever the expression row takes
    gridH(h) {return this.v().exprOn ? h - EXPRH : h},


    exprTop() {return this.gridH(this.vh)},


    noteName(n) {return noteName(n)},
    inScale(n) {return !this.scaleSet || this.scaleSet.has(pc(n - this.scaleRoot))},


    // Display geometry of note i; the editor's applies the drag transform
    noteRect(i) {
      const {t, note, dur, vel, chance} = this.pattern.notes[i]
      return {t, note, dur, vel, chance, sel: false}
    },


    // How many of them there are to draw.  The editor answers with what it has
    // committed and not yet seen echoed back (see NoteEditor.noteNow).
    noteTotal() {return this.pattern.notes.length},


    // The pitch rows on screen, top down: every row from the top edge, or --
    // folded -- the rows that hold notes (see foldRows)
    visibleRows(gh) {
      if (!this.pitched) return [{n: 0, y: this.rulerH}]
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
      if (!this.pitched) return lit
      const pat  = this.pattern
      const beat = this.playhead

      for (const n of pat.notes)
        if (n.t <= beat && beat < n.t + n.dur) lit.add(n.note)

      if (this.drag?.mode == 'key') lit.add(this.drag.note)
      return lit
    },


    // Pitch span of the pattern: the note on top and how many rows it takes
    noteRange() {
      let lo = 127
      let hi = 0

      // A note with no pitch is skipped rather than folded in: Math.max with
      // `undefined` is NaN, NaN fails the empty test below (every comparison
      // against it is false), and a NaN window draws NOTHING -- one malformed
      // note and the whole roll reads as empty.
      for (const n of this.pattern.notes) {
        if (!isFinite(n.note)) continue
        lo = Math.min(lo, n.note)
        hi = Math.max(hi, n.note)
      }
      if (hi < lo) {                         // empty: a middle-range window
        lo = 48
        hi = 72
      }
      return {hi, rows: hi - lo + 1}
    },


    // A fitted view: the pattern's whole extent across the width, with
    // its notes framed vertically.  Handed back rather than written to the
    // component -- an editor's zoom and scroll are the user's, and drawing a
    // small preview must not move them (see v()).
    fitView(w, h) {
      const pxPerBeat = (w - this.keyW) / this.extent
      if (!this.pitched)
        return {exprOn: false, pxPerBeat, scrollX: 0, rowH: h, topNote: 0}

      const {hi, rows} = this.noteRange()
      // Exactly the note rows, however thin (drawNote keeps them visible), but
      // capped so a one-note pattern isn't a single fat row.  Centered then.
      const rowH = Math.min(32, h / rows)

      return {
        exprOn:    false,                    // the expression row is the editor's
        pxPerBeat,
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

      // Drawn in CSS px on a bitmap at the display's resolution, `w` by `h`
      // (see ui/Canvas.fitCanvas)
      const {w, h, scale} = fitCanvas(el)
      if (!w || !h) return

      this.scale = scale
      this.cw    = w
      this.ch    = h
      // The view, which is the canvas less the scrollbars an editor draws along
      // its bottom and right (see NoteEditor.paintBars)
      this.vw    = this.editing && this.crossBar ? w - SB : w
      this.vh    = this.editing ? h - SB : h

      // A thumbnail is fitted to its own box every time; an editor keeps the
      // view the user put it in, scaled with the box and clamped to what is
      // still reachable.
      if (this.editing) {
        this.fitted = null
        this.rescale(this.vw, this.vh)
        this.clampView(this.vw, this.vh)
      } else this.fitted = this.fitView(w, h)

      const ctx = this.scene.begin(el, this.scale).ctx
      this.renderScene(ctx, this.vw, this.vh)
      this.paintBars?.(ctx, w, h)
      this.paint()
    },


    // Blit the cached scene, then overlay the moving playhead and lit keys.
    // Cheap enough to run every animation frame.
    paint() {this.paintOn(this.$refs.canvas)},


    paintOn(el) {
      if (!el?.width || this.scene.el.width != el.width) return
      const ctx  = el.getContext('2d')
      const gh   = this.gridH(this.vh)
      const rowH = this.v().rowH

      this.scene.blit(ctx)
      ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0)

      // Currently-sounding keys highlight (scene holds only the base keys), in
      // the notes' own colour
      for (const n of this.litNotes()) {
        const y = this.noteToY(n)
        if (this.rulerH <= y + rowH && y < gh) {
          ctx.fillStyle = T.notes
          ctx.fillRect(0, y + 0.5, this.keyW - 1, rowH - 1)
          this.keyName(ctx, n, y, rowH, T.keyInkLit)
        }
      }

      if (this.playhead) {
        const x = this.beatToX(this.playhead)
        if (this.keyW <= x && x <= this.vw) {
          ctx.strokeStyle = T.head
          this.line(ctx, x, this.rulerH, x, gh)
        }
      }
    },


    renderScene(ctx, w, h) {
      const v    = this.v()
      const gh   = this.gridH(h)             // grid height above the expression row
      const rowH = this.pitched ? v.rowH : gh - this.rulerH
      const ppb  = v.pxPerBeat
      ctx.fillStyle = T.editorBg
      ctx.fillRect(0, 0, w, h)

      // Pitch rows, top-down.  Rows off the selected scale are darker: nothing
      // can be put there.
      for (const {n, y} of this.visibleRows(gh)) {
        ctx.fillStyle = (this.inScale(n) ? ROW : ROWOFF)[isBlack(n) ? 1 : 0]
        ctx.fillRect(this.keyW, y, w - this.keyW, rowH)
        ctx.strokeStyle = n % 12 == 0 ? T.rowLineC : T.rowLine
        this.line(ctx, this.keyW, y + rowH, w, y + rowH)
      }

      // Grid: the snap, the beats and the bars (see ui/editor/chrome.js)
      paintTimeGrid(ctx, {xOf: b => this.beatToX(b), start: v.scrollX,
        ppb, x0: this.keyW, x1: w, y0: this.rulerH, y1: gh, snap: this.snap,
        bar: this.barBeats})

      // The editor's numbered bar strip.  A thumbnail has none: at its size the
      // numbers would be soup (see ui/editor/editorBase.js).
      this.drawRuler?.(ctx, w)

      // Notes
      for (let i = 0, n = this.noteTotal(); i < n; i++)
        this.drawNote(ctx, w, rowH, ppb, this.noteRect(i))

      // The editor's drag feedback: create preview, ghost copies, marquee
      this.drawOverlays?.(ctx, w, rowH, ppb)

      // The loop, as a wave editor draws a sample's (see ui/editor/loopPaint.js), over
      // the notes.  In the editor only: on the face it is a line nothing can
      // take hold of.
      this.drawLoop?.(ctx, w, gh)

      this.drawKeys(ctx, gh)
      if (v.exprOn) this.drawExpr(ctx, w, h)
    },


    drawNote(ctx, w, rowH, ppb, r) {
      if (!this.pitched) return this.drawEvent(ctx, w, rowH, ppb, r)
      const x  = this.beatToX(r.t)
      const nw = r.dur * ppb
      if (x + nw < this.keyW || w < x) return
      const y  = this.noteToY(r.note)
      if (Number.isNaN(y)) return            // folded away
      const xx = Math.max(this.keyW, x)
      const nh = Math.max(1, rowH - 2)       // the preview's rows can be thin

      // As a note is drawn everywhere (see NoteUI.paintNote).  Duller off the
      // selected scale: imported notes, or a scale changed under them.
      paintNote(ctx, {x: xx, y: y + 1, w: x + nw - xx, h: nh}, r,
        {on: r.sel, off: !this.inScale(r.note), name: this.noteName(r.note)})
    },


    // ...or an EVENT, which has no pitch: its whole column dim, and as much of it
    // lit as it is struck hard (see ui/kinds/seq/SeqUI.paintEvent) -- or, in
    // the editor, as the value its mode sets, in that mode's color
    // (`level`, `hue`: see SeqEditor.noteRect)
    drawEvent(ctx, w, rowH, ppb, r) {
      const x = this.beatToX(r.t), nw = r.dur * ppb
      if (x + nw < this.keyW || w < x) return
      const xx = Math.max(this.keyW, x)

      paintEvent(ctx, {x: xx, y: this.rulerH + 1, w: x + nw - xx,
        h: Math.max(1, rowH - 2)}, r.level ?? r.vel ?? 0.8,
      {hue: r.hue ?? PHOSPHOR.cyan, on: r.sel, may: (r.chance ?? 1) < 1})
    },


    drawKeys(ctx, h) {
      const rowH  = this.v().rowH
      const scale = this.scaleSet

      ctx.fillStyle    = T.keyBg
      ctx.fillRect(0, 0, this.keyW, h)
      if (!this.pitched) return

      for (const {n, y} of this.visibleRows(h)) {
        ctx.fillStyle = isBlack(n) ? T.keyBlack : T.keyWhite
        ctx.fillRect(0, y + 0.5, this.keyW - 1, rowH - 1)

        // Scale marker: gold on the root, green on other in-scale keys
        if (scale && this.inScale(n)) {
          ctx.fillStyle = pc(n - this.scaleRoot) == 0 ? T.keyRoot : T.keyScale
          ctx.fillRect(this.keyW - 5, y + 1.5, 3, rowH - 2)
        }

        this.keyName(ctx, n, y, rowH,
          isBlack(n) ? T.keyInkBlack : T.keyInkWhite)
      }

      ctx.strokeStyle = T.keyBg
      this.line(ctx, this.keyW, 0, this.keyW, h)
    },


    // A key's name, on the key or on its lit fill (see paintOn)
    keyName(ctx, n, y, rowH, color) {
      if (rowH < 8) return
      ctx.fillStyle    = color
      ctx.font         = KEYFONT
      ctx.textBaseline = 'middle'
      ctx.fillText(noteName(n), KEYX, y + rowH / 2)
      ctx.textBaseline = 'alphabetic'
    },


    line(ctx, x0, y0, x1, y1) {
      ctx.beginPath()
      ctx.moveTo(x0, y0)
      ctx.lineTo(x1, y1)
      ctx.stroke()
    },
  },
}
