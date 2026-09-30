import {NOTE_NAMES, SCALES} from '../engine/note.js'
import {elData}   from '../components/uiElement.js'
import {barBeats} from '../engine/transport.js'
import stateSub   from './stateSub.js'
import {NOTECOL}  from './voiceColor.js'   // note fill: plain, selected
import {NoteClip} from '../engine/clipKinds.js'
import {paintLoop} from './loopPaint.js'
import {fitCanvas, Scene, snapPx, paintBox, rescaling} from './Canvas.js'

// What the thumbnail and the editor share: the pattern, the scale, the view
// mapping and the whole rendering of a piano roll onto a canvas.  The face
// element (ui/PianoRoll.vue) is a fitted preview of it; the editor
// (components/PianoRollEditor.vue) is the same picture at the user's own zoom,
// with the gestures on top -- so the drag-dependent pieces are hooks the editor
// overrides (noteRect, loopNow, loopHover, drawOverlays, drawLane) and the
// mixin's own answers are the still ones.
//
// A host provides: `comp`, `compID`, `config` and a `ui` entry (prop or
// computed), the elemLeaf mixin, and -- if it edits --
// `editing: true` plus the view fields (pxPerBeat, rowH, scrollX, topNote),
// clampView and ppbOf.  A non-editor is fitted to its box on every draw instead.

export const KEYW   = 44                     // key column width (px)
const KEYFONT       = '8px sans-serif'       // a key's name
const KEYX          = 4                      // ...where it starts
const MARKW         = 6                      // ...and the scale marker after
export const EDGE   = 6                      // resize handle width (px)
export const LANEH  = 64                     // velocity/pressure/glide lane (px)

const GRIDMIN = 5                            // px between lines worth drawing
const LABELH  = 9                            // px of note before it is named

// Grid lines, coarsest brightest.  All three are drawn a whole pixel wide on a
// half-pixel: the thinner widths this had were rendered as a blur across two
// pixels at half the intensity, which is most of why the fine ones could not
// be seen at all (Joseph, 2026-09-11).
const SNAPL = '#464646'                      // the snap an edit lands on
const BEATL = '#5a5a5a'                      // the beat
const BARL  = '#7a7a7a'                      // the bar

const BLACK   = [1, 3, 6, 8, 10]
const ROW     = ['#2a2a2a', '#232323']       // grid row fill: white, black
const ROWOFF  = ['#171717', '#131313']       // ... off the selected scale
const NOTEOFF = ['#2d5c8a', '#4e7cad']       // ... off the selected scale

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
  mixins: [stateSub, rescaling()],           // the playhead push (see onMessage)
  data() {return {playhead: 0}},             // beats into the pattern


  // None of them reactive: the canvas is drawn imperatively.
  //  - scene:  the cached scene, blitted every animation frame
  //  - fitted: the thumbnail's own view, rebuilt on every draw (see v())
  //  - lastBox: the grid it was last drawn at, for the rescale (see rescale)
  //  - cw, ch, scale: the canvas in CSS px, and its bitmap's (see draw)
  created() {
    this.scene   = new Scene
    this.fitted  = null
    this.lastBox = null
    this.cw = this.ch = 0
    this.scale   = 1
  },


  computed: {
    data() {return elData(this.comp, this.ui)},

    // Where the pattern being drawn LIVES, as a path into config.data.  The
    // component's own by default -- whichever of its patterns is on show -- and
    // a host may name another: a Lanes note CLIP is one, which is how the same
    // roll edits a Piano Roll's pattern and a clip on a lane without knowing
    // the difference (see docs/Lanes.md, components/ClipEditor.vue).
    patPath() {
      return this.bag ?? ['data', 'patterns', this.data.pattern]
    },


    pattern() {
      let v = this.comp
      for (const k of this.patPath) v = v?.[k]

      return v ?? {notes: [], play: {from: 0, bars: 4}}
    },


    // What plays, in BEATS -- the unit a note's `t` is in and so the unit this
    // whole view lays out in: the pattern's own loop, whether the pattern is a
    // Piano Roll's or a clip's on a lane (see engine/clipKinds.NoteClip).
    loop() {
      const {from, len} = NoteClip.loop(this.pattern, this.barBeats)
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

    // The key column: the editor's has room to spare, and the face's is just
    // wide enough to name the keys
    keyW() {return this.editing ? KEYW : faceKeys()},

    // The grid an edit lands on, which is also the grid that is DRAWN: a line
    // behind the notes that a note cannot land on is a lie.  Here rather than
    // on the editor because the picture is drawn from it (see renderScene).
    snap() {return this.data.snap ?? 0.25},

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
    barBeats() {this.draw()},
  },


  mounted() {this.draw()},


  methods: {
    onMessage(msg) {this.playhead = msg.data},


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


    // Grid height: the canvas less whatever the expression lane takes
    gridH(h) {return this.v().laneOn ? h - LANEH : h},


    laneTop() {return this.gridH(this.ch)},


    noteName(n) {return noteName(n)},
    inScale(n) {return !this.scaleSet || this.scaleSet.has(pc(n - this.scaleRoot))},


    // The editor answers with the live drag value while an edge is held, and
    // with the edge under the pointer
    loopNow()   {return this.loop},
    loopHover() {return ''},


    // Display geometry of note i; the editor's applies the drag transform
    noteRect(i) {
      const {t, note, dur, vel, chance} = this.pattern.notes[i]
      return {t, note, dur, vel, chance, sel: false}
    },


    // How many of them there are to draw.  The editor answers with what it has
    // committed and not yet seen echoed back (see PianoRollEditor.noteNow).
    noteTotal() {return this.pattern.notes.length},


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
      const {hi, rows} = this.noteRange()
      // Exactly the note rows, however thin (drawNote keeps them visible), but
      // capped so a one-note pattern isn't a single fat row.  Centered then.
      const rowH = Math.min(32, h / rows)

      return {
        laneOn:    false,                    // the expression lane is the editor's
        pxPerBeat: (w - this.keyW) / this.extent,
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

      // A thumbnail is fitted to its own box every time; an editor keeps the
      // view the user put it in, scaled with the box and clamped to what is
      // still reachable.
      if (this.editing) {
        this.fitted = null
        this.rescale(w, h)
        this.clampView(w, h)
      } else this.fitted = this.fitView(w, h)

      this.renderScene(this.scene.begin(el, this.scale).ctx, w, h)
      this.paint()
    },


    // A box that changed keeps showing what it was showing: both zooms scale
    // with it, so a panel dragged taller magnifies the same notes instead of
    // revealing two more octaves (Joseph, 2026-09-11).  Anchored at the top
    // left, which with both axes scaled exactly holds the whole window -- the
    // last row and the last beat included.
    //
    // The GRID and not the canvas, so opening the expression lane -- which
    // takes 64px off the bottom -- scales the rows by the same rule.
    rescale(w, h) {
      const gw  = w - this.keyW
      const gh  = this.gridH(h) - this.rulerH
      const was = this.lastBox
      this.lastBox = {w: gw, h: gh}
      if (!was || was.w <= 0 || was.h <= 0 || gw <= 0 || gh <= 0) return

      if (gw != was.w) this.pxPerBeat = this.ppbOf(this.pxPerBeat * gw / was.w)
      if (gh != was.h) this.rowH = clamp(this.rowH * gh / was.h, 6, 32)
    },


    // Blit the cached scene, then overlay the moving playhead and lit keys.
    // Cheap enough to run every animation frame.
    paint() {this.paintOn(this.$refs.canvas)},


    paintOn(el) {
      if (!el?.width || this.scene.el.width != el.width) return
      const ctx  = el.getContext('2d')
      const gh   = this.gridH(this.ch)
      const rowH = this.v().rowH

      this.scene.blit(ctx)
      ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0)

      // Currently-sounding keys highlight (scene holds only the base keys), in
      // the notes' own colour
      for (const n of this.litNotes()) {
        const y = this.noteToY(n)
        if (this.rulerH <= y + rowH && y < gh) {
          ctx.fillStyle = NOTECOL[0]
          ctx.fillRect(0, y + 0.5, this.keyW - 1, rowH - 1)
          this.keyName(ctx, n, y, rowH, '#000')
        }
      }

      if (this.playhead) {
        const x = this.beatToX(this.playhead)
        if (this.keyW <= x && x <= this.cw) {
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
        ctx.fillRect(this.keyW, y, w - this.keyW, rowH)
        ctx.strokeStyle = n % 12 == 0 ? '#111' : '#191919'
        this.line(ctx, this.keyW, y + rowH, w, y + rowH)
      }

      // Grid: the snap first, then the beats and bars over it.  Three passes
      // and not one loop, because a triplet or a dotted snap does not divide a
      // beat -- a single step lands on 1/3 and never on 1, so the beat lines
      // would simply not be drawn.
      //
      // The beats go only where the snap is at least as fine as one.  A half
      // or a whole-note snap is COARSER, and drawing every beat over it says
      // the grid is something a note cannot land on -- so there it stands in
      // for the beat and takes its weight (Joseph, 2026-09-11).
      const bb   = this.barBeats
      const fine = this.snap <= 1
      ctx.lineWidth = 1
      this.gridLines(ctx, w, gh, this.snapStep(), fine ? SNAPL : BEATL)
      if (fine) this.gridLines(ctx, w, gh, 1, BEATL)
      this.gridLines(ctx, w, gh, bb, BARL)

      this.drawRuler(ctx, w)

      // Notes
      for (let i = 0, n = this.noteTotal(); i < n; i++)
        this.drawNote(ctx, w, rowH, ppb, this.noteRect(i))

      // The editor's drag feedback: create preview, ghost copies, marquee
      this.drawOverlays?.(ctx, w, rowH, ppb)

      // The loop, as a wave editor draws a sample's (see ui/loopPaint.js), over
      // the notes.  In the editor only: on the face it is a line nothing can
      // take hold of.
      if (this.editing) {
        const lp = this.loopNow()
        paintLoop(ctx, [this.beatToX(lp.from), this.beatToX(lp.to)],
          {x0: this.keyW, x1: w, top: 0, h: gh, hover: this.loopHover()})
      }

      this.drawKeys(ctx, gh)
      if (v.laneOn) this.drawLane(ctx, w, h)
    },


    // What the snap grid is DRAWN at: the snap itself, halved in density until
    // its lines are far enough apart to read.  Zoomed out, a 1/32 grid that
    // simply dropped left nothing between the beats; this leaves 1/16, then
    // 1/8, and only then hands over to the beat (Joseph, 2026-09-11).
    //
    // Every step it passes through is still a place a note can land, the
    // triplets included -- every other 1/3 is a 2/3.
    snapStep() {
      const ppb = this.v().pxPerBeat
      let step  = this.snap
      // ...to the bar and no further: past that the bar pass has it covered
      while (ppb * step < GRIDMIN && step < this.barBeats) step *= 2
      return step
    },


    // One line every `step` beats across the grid, skipped entirely where they
    // would be closer together than GRIDMIN and so read as a wash.
    //
    // On a half-pixel, so a 1px line lands ON one pixel instead of blurring
    // across two at half the intensity it was asked for.
    gridLines(ctx, w, gh, step, color) {
      const v = this.v()
      if (step * v.pxPerBeat < GRIDMIN) return

      ctx.strokeStyle = color

      for (let i = Math.floor(v.scrollX / step); ; i++) {
        const x = this.beatToX(i * step)
        if (w < x) break
        if (this.keyW <= x) {
          const px = Math.round(x) + 0.5
          this.line(ctx, px, this.rulerH, px, gh)
        }
      }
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
        if (x < this.keyW) continue
        ctx.strokeStyle = '#333'
        this.line(ctx, x, 0, x, rh)
        ctx.fillText(bar + 1, x + 4, rh - 5)
      }
    },


    drawNote(ctx, w, rowH, ppb, r) {
      const x  = this.beatToX(r.t)
      const nw = r.dur * ppb
      if (x + nw < this.keyW || w < x) return
      const y  = this.noteToY(r.note)
      if (Number.isNaN(y)) return            // folded away
      const xx = Math.max(this.keyW, x)
      const nh = Math.max(1, rowH - 2)       // the preview's rows can be thin

      // On the pixel grid, border and all (see ui/Canvas.paintBox)
      const box = {x: xx, y: y + 1, w: x + nw - xx, h: nh}

      // Velocity is the brightness, so the mix reads without opening the lane
      ctx.globalAlpha = 0.35 + 0.65 * (r.vel ?? 0.8)
      // Off the selected scale (imported notes, or a scale changed under them)
      paintBox(ctx, box, (this.inScale(r.note) ? NOTECOL : NOTEOFF)[r.sel ? 1 : 0])
      ctx.globalAlpha = 1
      if (2 < nh) {
        // A note that may not sound is drawn broken.  Not by its alpha, which
        // already says how hard it was struck (see the fill above).
        const may = (r.chance ?? 1) < 1
        if (may) ctx.setLineDash([3, 2])
        paintBox(ctx, box, null, r.sel ? '#fff' : may ? '#6fa8dc' : '#111')
        if (may) ctx.setLineDash([])
      }

      this.nameNote(ctx, r.note, xx, y + 1, x + nw - xx, nh)
    },


    // What a bar IS, written in it wherever it is big enough to hold the name.
    // Light and not dark: the fill it sits on is the velocity's, and dark text
    // disappears on a quiet note (see the alpha in drawNote).
    //
    // By size alone, so a grid cell dragged big names its notes too and there
    // is no second rule for a thumbnail.
    nameNote(ctx, note, x, y, w, h) {
      if (h < LABELH) return
      const s = this.noteName(note)
      ctx.font = '9px sans-serif'
      if (w < ctx.measureText(s).width + 6) return

      ctx.fillStyle    = '#eaf4ff'
      ctx.textBaseline = 'middle'
      ctx.fillText(s, x + 3, y + h / 2)
      ctx.textBaseline = 'alphabetic'
    },


    drawKeys(ctx, h) {
      const rowH  = this.v().rowH
      const scale = this.scaleSet

      ctx.fillStyle    = '#000'
      ctx.fillRect(0, 0, this.keyW, h)

      for (const {n, y} of this.visibleRows(h)) {
        ctx.fillStyle = isBlack(n) ? '#1a1a1a' : '#e6e6e6'
        ctx.fillRect(0, y + 0.5, this.keyW - 1, rowH - 1)

        // Scale marker: gold on the root, green on other in-scale keys
        if (scale && this.inScale(n)) {
          ctx.fillStyle = pc(n - this.scaleRoot) == 0 ? '#ffd24a' : '#2ecc71'
          ctx.fillRect(this.keyW - 5, y + 1.5, 3, rowH - 2)
        }

        this.keyName(ctx, n, y, rowH, isBlack(n) ? '#999' : '#555')
      }

      ctx.strokeStyle = '#000'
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
