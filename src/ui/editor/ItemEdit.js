import {Echo} from './echo.js'
import {extend, ctrlKey, lockAxis} from '../pointer.js'
import {PHOSPHOR} from '../voiceColor.js'
import T from '../theme.js'

// How far a press moves before it counts as a drag (px).  What it decides is
// what the press did to the SELECTION, which is settled on the way up: see
// startItem.
export const TRAVEL = 3

// How near an edge of the region a press takes hold of it (px)
const EDGE = 6

const EMPTY = new Set()


// The GESTURES every editor shares, on whatever it holds -- notes, a curve's
// points (see docs/Clip_Kinds.md, The editor base).  What the left button does
// is the tool's (see ui/editor/tools.js); the selection, the region a band or a
// Time drag leaves behind, the 3px of travel that tells a click from a drag,
// the copy on Ctrl, the sweep of Erase and Cut, the clipboard, the arrows and
// Esc are the same for all of them.  What an ITEM is -- where it is, what a
// press on it takes hold of, how it moves, what cutting it means -- is the
// kind's, in a subclass (see ui/kinds/note/noteEdit.js,
// ui/kinds/curve/curveEdit.js).
//
// A plain class and not a mixin, so a view can drive one over a picture it
// draws itself: an editor over its one document, and a stack of lanes over
// every clip on it (see ui/lanes/LaneStack.vue).  Nothing in it is reactive,
// and nothing it holds goes into a document: what it commits is new lists.
//
// ENTRIES are what it edits, by index: an editor has one, 0; a stack one per
// clip it lets be edited in place.  The host answers:
//
//   items(i)                 entry i's list as the document has it
//   mapOf(i)                 where its items are on the canvas (below)
//   tool                     what the left button does: 'point', 'time',
//                            'draw', 'erase', 'cut'
//   commit(edits, desc)      an edit, as [{i, now, was}]: each entry's list as
//                            it becomes, and as the gesture STARTED from,
//                            which undoes it -- several entries as ONE step
//   preview(edits)           ...live, while a drag goes, as [{i, now}] (see
//                            `live`)
//   redraw()                 the picture is stale
//   capture(e)               hold the pointer
//   pasteAt(i)               where a paste lands, in the entry's time
//   hue                      the phosphor a band is drawn in, if not cyan
//
// A map is {xOf(t), tOf(x), yOf(c), cOf(y), ch, snapT(t, e, round), top,
// bottom, left, right}: time and the CROSS axis -- a pitch, a value -- to px
// and back, `yOf` the top of an item at `c` and `ch` how tall one is, a time
// snapped (Alt free), and the box the content is drawn in.
export class ItemEdit {
  // What the items are called, in an undo step
  static noun  = 'item'
  static nouns = 'items'

  // Whether a drag is heard as it goes (see ui/editHost.hostPreview).  A
  // curve drives a signal and a moved point is worth hearing moved; a note is
  // heard when it plays, and a move is only drawn.
  static live = false

  // What Ctrl-C last took, per kind: a note pasted into a curve is not a point
  static clip = null


  constructor(host) {
    this.host   = host
    this.echo   = new Echo
    this.picked = new Map      // entry -> Set of item indexes
    this.sel    = null         // the region: {i, t0, t1, c0, c1, time}
    this.drag   = null
    this.at     = 0            // the entry the last press was in
  }


  get kind() {return this.constructor}


  // --- the items -------------------------------------------------------------
  // What entry `i` holds as the host will have it once the echo lands
  now(i) {return this.echo.get(i, this.host.items(i)) ?? []}


  // ...as it is DRAWN: the drag's working copy while one is changing it --
  // `works` where a drag spans several entries, `work` where it is one
  shown(i) {
    const d = this.drag
    return d?.works?.get(i) ?? (d && d.i === i && d.work || this.now(i))
  }


  // What a drag has changed, entry by entry, against where it started
  edits(d, list = d.work) {
    return d.works ? [...d.works].map(([i, now]) => ({i, now,
      was: d.origs.get(i)})) : [{i: d.i, now: list, was: d.orig}]
  }


  // The echo has landed on entry `i`, or on all of them (see ui/editor/echo.js).
  // Whatever no longer exists leaves the selection, the list having changed
  // under it: an item is addressed by its index, and an undo, a bank switch or
  // a command that rewrites the list leaves indexes pointing past the end.
  echoed(i) {
    const had = i == undefined ? this.echo.clear() : this.echo.drop(i)
    this.prune()
    if (had) this.host.redraw()
  }


  prune() {
    for (const [i, set] of this.picked) {
      const n = this.now(i).length
      if (![...set].some(k => n <= k)) continue

      this.picked.set(i, new Set([...set].filter(k => k < n)))
    }
  }


  // --- the selection ---------------------------------------------------------
  pickedIn(i) {return this.picked.get(i) ?? EMPTY}


  // Whether item `k` of entry `i` is drawn selected: picked, or one a drag is
  // making (a copy, a note being drawn)
  isPicked(i, k) {
    const d = this.drag
    return this.pickedIn(i).has(k) ||
      !!(d?.mades?.get(i) ?? (d && d.i === i ? d.made : null))?.has(k)
  }


  // The picked indexes still in the list, in order
  picks(i) {
    const n = this.now(i).length
    return [...this.pickedIn(i)].filter(k => k < n).sort((a, b) => a - b)
  }


  count() {
    let n = 0
    for (const s of this.picked.values()) n += s.size
    return n
  }


  setPicks(i, set) {
    this.picked = new Map(set.size ? [[i, new Set(set)]] : [])
    this.host.redraw()
  }


  clearPicks() {
    this.picked = new Map
    this.host.redraw()
  }


  // Everything in the entry
  selectAll(i = this.at) {
    this.setPicks(i, new Set(this.now(i).map((_, k) => k)))
  }


  // --- committing --------------------------------------------------------------
  // One edit of one entry, held until its echo lands (see now)
  commit(i, now, was, desc) {this.commitAll([{i, now, was}], desc)}


  // ...of several, as ONE step: a selection across four clips deleted is one
  // step to undo, not four
  commitAll(edits, desc) {
    for (const e of edits) this.echo.hold(e.i, e.now)
    this.host.commit(edits, desc)
    this.host.redraw()
  }


  // ...a list of items taken out, as one step, from `list` -- what a sweep
  // started from, else what there is.  What may not go -- a curve's endpoints
  // -- stays.
  remove(i, idx, desc = `delete ${this.kind.nouns}`, list = this.now(i)) {
    const e = this.without(i, idx, list)
    if (!e) return

    this.picked.delete(i)
    this.commitAll([e], desc)
  }


  without(i, idx, was) {
    const out = new Set([...idx].filter(k => this.removable(was, k)))
    return out.size ? {i, was, now: was.filter((_, k) => !out.has(k))} : null
  }


  // Every entry's selection, taken out as one step
  deleteSelected() {
    const edits = [...this.picked.keys()]
      .map(i => this.without(i, this.picks(i), this.now(i))).filter(Boolean)
    if (!edits.length) return

    this.picked = new Map
    this.commitAll(edits, `delete ${this.kind.nouns}`)
  }


  // --- pressing ----------------------------------------------------------------
  // A press on entry `i` of the content.  Everything that means the same
  // whichever tool is active -- a view's bars, a ruler, a roll's keys -- is the
  // host's and has been answered before this.
  //
  // An edge of the region first, whatever the tool: it is a handle, and a
  // handle you cannot take hold of because an item is under it is no handle.
  // The Time tool comes before the hit test because a span of time is dragged
  // over items as often as over gaps; the rest read it first.
  down(e, x, y, i) {
    this.pressAt(x, y, i)

    const tool = this.host.tool
    const edge = this.selEdge(i, x, y)

    if (edge) this.startSelEdge(i, edge)
    else if (tool == 'time' && !extend(e)) this.startTime(i, x, e)
    else {
      const hit = this.hit(i, x, y)

      if (tool == 'erase' || tool == 'cut') this.startStrike(i, hit, x, e)
      else if (hit) this.startItem(i, hit, e)
      else if (extend(e) || tool != 'draw') this.startBand(i, x, y, e)
      else this.startCreate(i, x, y, e)
    }

    this.host.redraw()
  }


  // Where a press landed, which is what a drag is measured from
  pressAt(x, y, i) {
    this.at = i
    this.x0 = x
    this.y0 = y
  }


  // A press on an item the host has already found -- a stack of lanes, whose
  // own tools act on its clips and not on what is in them, takes the item
  // gestures alone
  press(e, x, y, i, hit) {
    this.pressAt(x, y, i)
    this.startItem(i, hit, e)
    this.host.redraw()
  }


  // A press on an item.  What it does to the SELECTION waits for the release:
  // a press on something already selected must leave it alone, or a Ctrl-drag
  // copies everything EXCEPT the item under the pointer, and a plain drag of
  // a chord collapses it to one note before it has moved (Joseph,
  // 2026-09-11).  `pick` is what the release settles if nothing moved.
  startItem(i, hit, e) {
    const had = this.pickedIn(i).has(hit.k)

    if (!had) {
      if (!extend(e) && !ctrlKey(e)) this.picked = new Map
      this.picked.set(i, new Set([...this.pickedIn(i), hit.k]))
    }

    this.drag = {mode: 'move', i, k: hit.k, dt: 0, dc: 0, orig: this.now(i),
      pick: had ? hit.k : -1, shift: extend(e), copy: ctrlKey(e)}
  }


  // Empty space with nothing to write there: a band that selects what it
  // covers, live, as it is dragged.  Plain it REPLACES the selection and
  // Shift adds to it -- the layout-surface rule, reached here by the Pointer
  // tool or by Shift (see docs/Mouse_Input.md).
  //
  // `base` is what the band is added TO, held so an item the band has left
  // again is dropped again: the selection is recomputed on every move rather
  // than accumulated (see selectSel).
  startBand(i, x, y, e) {
    const m = this.host.mapOf(i)

    this.drag = {mode: 'band', i, t0: m.tOf(x), c0: m.cOf(y),
      base: extend(e) ? new Set(this.pickedIn(i)) : new Set}
    this.sel = null
  }


  // The Time tool's press: the same band, spanning the whole cross axis
  startTime(i, x, e) {
    this.drag = {mode: 'time', i, t0: this.timeAt(i, x, e), base: new Set}
    this.sel  = null
  }


  // Where a time-range edge lands: on the snap, never before the start
  timeAt(i, x, e) {
    const m = this.host.mapOf(i)
    return Math.max(0, m.snapT(m.tOf(x), e, Math.round))
  }


  // Erase and Cut are one gesture with two commits: what the pointer crosses
  // while the button is down is remembered and drawn as good as gone, then
  // applied on release -- so a sweep through a chord is ONE undo step, and
  // the indices it holds cannot move under it on the way.
  startStrike(i, hit, x, e) {
    this.drag = {mode: this.host.tool, i, hit: new Map, at: 0, orig: this.now(i)}
    this.strike(hit, x, e)
  }


  // ...one item into that sweep.  What is kept is where the cut lands; an
  // erase has nothing to remember but that the item was touched.
  strike(hit, x, e) {
    const d = this.drag
    if (d.mode == 'cut') d.at = this.timeAt(d.i, x, e)

    if (!hit || d.hit.has(hit.k)) return
    if (d.mode == 'erase')
      return this.removable(d.orig, hit.k) && d.hit.set(hit.k, true)

    if (this.cuts(d.orig[hit.k], d.at)) d.hit.set(hit.k, d.at)
  }


  // --- dragging ----------------------------------------------------------------
  // True while a gesture of this editor's is under way, which is then the only
  // thing the pointer is doing
  move(e, x, y) {
    const d = this.drag
    if (!d) return false

    // Whether this press has become a drag, which is what the release asks
    // before it touches the selection (see startItem)
    if (!d.moved && TRAVEL < Math.abs(x - this.x0) + Math.abs(y - this.y0))
      d.moved = true

    if (d.mode == 'erase' || d.mode == 'cut')
      this.strike(this.hit(d.i, x, y), x, e)

    // The three that drag a region out or reshape one.  Each writes `sel`
    // and then takes the selection off it, so what is held always matches
    // what is drawn -- there is no "on release" step to get them back in
    // line (Joseph, 2026-09-11).
    else if (d.mode == 'time') {
      const t = this.timeAt(d.i, x, e)
      this.sel = {i: d.i, t0: Math.min(d.t0, t), t1: Math.max(d.t0, t),
        c0: -Infinity, c1: Infinity, time: true}
      this.selectSel(d.base)

    } else if (d.mode == 'band') {
      const m = this.host.mapOf(d.i)
      const t = m.tOf(x), c = m.cOf(y)
      this.sel = {i: d.i, t0: Math.min(d.t0, t), t1: Math.max(d.t0, t),
        c0: Math.min(d.c0, c), c1: Math.max(d.c0, c), time: false}
      this.selectSel(d.base)

    } else if (d.mode == 'sel') this.dragSelEdge(d, x, y, e)

    // A click is not an edit: nothing moves -- and nothing SNAPS -- until the
    // pointer has actually gone somewhere
    else if (d.mode == 'move') {
      if (d.moved) this.moveTo(d, x, y, e)

    } else this.dragTo(d, x, y, e)

    if ((d.work || d.works) && this.heard(d))
      this.host.preview(this.edits(d).map(({i, now}) => ({i, now})))
    this.host.redraw()
    return true
  }


  // Whether a drag is heard as it goes (see `live`)
  heard(d) {return this.kind.live}


  // The selection, moved -- or copied, on Ctrl -- by where the grabbed item
  // has got to.  Shift locks the drag to the axis it has moved furthest
  // along, as FL's does: transposing a chord without nudging its timing, or
  // the other way round, is otherwise a very steady hand.
  //
  // What snaps is the grabbed item's START, not the distance travelled: an
  // item written off the grid lands ON it, and the rest of the selection
  // keeps its timing relative to that one.
  moveTo(d, x, y, e) {
    const m    = this.host.mapOf(d.i)
    const it   = d.orig[d.k]
    const lock = lockAxis(e) &&
      (Math.abs(x - this.x0) < Math.abs(y - this.y0) ? 'y' : 'x')
    const raw  = m.tOf(x) - m.tOf(this.x0)

    d.dt = lock == 'y' ? 0 : this.timeBy(d, m, it.t + raw, e)
    d.dc = lock == 'x' ? 0 : this.crossBy(d, m, y, e)

    const set = new Set(this.picks(d.i))
    if (!d.copy) return d.work = this.moved(d.orig, set, d.dt, d.dc)

    // A copy leaves the originals where they are and draws the copies beside
    // them, selected: seeing only the destination says nothing about what is
    // being left behind
    const {list, at} = this.add(d.orig,
      this.moved(d.orig, set, d.dt, d.dc).filter((_, k) => set.has(k)))
    d.work = list
    d.made = new Set(at)
  }


  // How far the grabbed item's time moves, to `t` snapped -- and how far the
  // cross axis, from the pointer: a whole number of rows for notes, a snapped
  // value for a curve's point
  timeBy(d, m, t, e) {return m.snapT(t, e, Math.round) - d.orig[d.k].t}
  crossBy(d, m, y) {return m.cOf(y) - m.cOf(this.y0)}


  // One edge (or one corner) of the region, following the pointer.  Dragged
  // past the opposite edge the two swap, and the handle swaps with them --
  // so the edge under the pointer stays the edge under the pointer.
  dragSelEdge(d, x, y, e) {
    const s = {...this.sel}
    const m = this.host.mapOf(d.i)

    if (d.ex) s[d.ex < 0 ? 't0' : 't1'] = this.timeAt(d.i, x, e)
    if (d.ey) s[d.ey < 0 ? 'c0' : 'c1'] = this.clampC(m.cOf(y))
    if (s.t1 < s.t0) {[s.t0, s.t1] = [s.t1, s.t0]; d.ex = -d.ex}
    if (s.c1 < s.c0) {[s.c0, s.c1] = [s.c1, s.c0]; d.ey = -d.ey}

    this.sel = s
    this.selectSel(d.base)
  }


  // What the region covers, plus whatever it was told to keep.  Recomputed
  // in full every time it moves, which is what makes an item the band has
  // slid off come back OUT of the selection.
  selectSel(base) {
    const s   = this.sel
    const set = new Set(base)

    if (s) this.now(s.i).forEach((it, k) => this.inRegion(it, s) && set.add(k))

    this.picked = new Map(set.size ? [[s?.i ?? this.at, set]] : [])
  }


  // --- releasing ---------------------------------------------------------------
  up() {
    const d = this.drag
    if (!d) return
    this.drag = null

    if (d.mode == 'erase' || d.mode == 'cut') return this.commitStrike(d)

    // A region drag has nothing to commit -- it wrote as it went -- except
    // when it never went anywhere: a press that did not travel is a click on
    // the content, and a click on the content drops the region and the
    // selection.
    if (d.mode == 'time' || d.mode == 'band' || d.mode == 'sel') {
      if (!d.moved && d.mode != 'sel') {
        this.sel    = null
        this.picked = new Map(d.base.size ? [[d.i, d.base]] : [])
      }
      return this.host.redraw()
    }

    // A press that never travelled settles the selection instead of moving
    // anything: Ctrl takes that item out of it, a plain click keeps only it,
    // and Shift leaves what it added alone (see startItem)
    if (!d.moved && 0 <= d.pick) {
      if (d.copy) this.picked.get(d.i)?.delete(d.pick)
      else if (!d.shift) this.setPicks(d.i, new Set([d.pick]))
      return this.host.redraw()
    }

    if (d.mode == 'move') {
      if (!d.work && !d.works || !d.dt && !d.dc) return this.host.redraw()

      const n = this.kind.nouns
      this.commitAll(this.edits(d), d.copy ? `copy ${n}` : `move ${n}`)
      if (d.copy) this.pickMade(d)
      return
    }

    this.release(d)
  }


  // A gesture of the kind's own let go (see dragTo)
  release(d) {this.host.redraw()}


  // The Erase sweep, as one step (see startStrike) -- and the Cut sweep, which
  // replaces the list outright: each struck item becomes what the cut leaves
  // of it, everything else is itself
  commitStrike(d) {
    if (d.mode == 'erase')
      return this.remove(d.i, d.hit.keys(), `erase ${this.kind.nouns}`, d.orig)

    if (!d.hit.size) return this.host.redraw()

    this.picked.delete(d.i)
    this.commit(d.i, this.cutList(d.orig, d.hit), d.orig,
      `cut ${this.kind.nouns}`)
  }


  // Abort a gesture without committing (Esc, or lost capture).  A region drag
  // has written both the region and the selection as it went, so backing out
  // of one is putting both back; one that was heard as it went is heard as it
  // was.
  cancel() {
    const d = this.drag
    if (!d) return false
    this.drag = null

    if (d.mode == 'band' || d.mode == 'time') this.sel = null
    if (d.mode == 'sel') this.sel = d.sel0
    if (d.mode == 'band' || d.mode == 'time' || d.mode == 'sel')
      this.selectSel(d.base)

    if ((d.work || d.works) && this.heard(d))
      this.host.preview(this.edits(d).map(({i, was}) => ({i, now: was})))
    this.cancelled(d)
    this.host.redraw()
    return true
  }


  // ...what the kind's own gestures put back
  cancelled(d) {}


  // --- the region ----------------------------------------------------------------
  // Where it is on screen, UNCLIPPED -- a scrolled-away edge has to land off
  // the content, or the top of it would answer as a handle wherever the view
  // happens to be.  Drawing clips it (see paintSel).
  //
  // A time range is the full height: what it holds is a span of time and
  // every value there is.
  selRect() {
    const s = this.sel
    if (!s) return null
    const m = this.host.mapOf(s.i)

    return {
      x0: m.xOf(s.t0),
      x1: m.xOf(s.t1),
      y0: s.time ? m.top : m.yOf(s.c1),
      y1: s.time ? m.bottom : m.yOf(s.c0) + m.ch,
    }
  }


  // Which edge of it a point is on, as {ex, ey} in -1/0/1 -- t0/t1 and the
  // low/high cross value.  That pair is also what a drag on the handle moves,
  // so there is one description of a corner and not four.
  selEdge(i, x, y) {
    const r = this.sel && this.sel.i === i && this.selRect()
    if (!r || x < r.x0 - EDGE || r.x1 + EDGE < x) return null
    if (y < r.y0 - EDGE || r.y1 + EDGE < y) return null

    const ex = Math.abs(x - r.x0) <= EDGE ? -1
      : Math.abs(x - r.x1) <= EDGE ? 1 : 0
    const ey = this.sel.time ? 0
      : Math.abs(y - r.y0) <= EDGE ? 1
        : Math.abs(y - r.y1) <= EDGE ? -1 : 0

    return ex || ey ? {ex, ey} : null
  }


  // No base: the region IS the selection once it is being adjusted, so what
  // it no longer covers is let go (see selectSel).  `sel0` is what Escape
  // puts back.
  startSelEdge(i, g) {
    this.drag = {mode: 'sel', i, ...g, base: new Set, sel0: {...this.sel}}
  }


  // Whether a point is inside a TIME range, which is what claims the right
  // button.  A band bounded across is not one: the things that menu offers
  // all move time across the whole of the other axis.
  inTimeSel(x, y) {
    const r = this.sel?.time ? this.selRect() : null
    const m = r && this.host.mapOf(this.sel.i)

    return !!r && m.left <= x && r.x0 <= x && x <= r.x1 && r.y0 <= y && y <= r.y1
  }


  // The cursor for the edge of the region under the pointer
  static edgeCursor(g) {
    if (!g.ey) return 'ew-resize'
    if (!g.ex) return 'ns-resize'
    // Top-left and bottom-right lie along one diagonal, the other two along
    // the other
    return (g.ex < 0) == (0 < g.ey) ? 'nwse-resize' : 'nesw-resize'
  }


  // The region: the Time tool's span across everything, or the band a Pointer
  // drag left round the items it holds.  Drawn whether or not a drag is on,
  // because it STAYS -- it is the band at the size the pointer last left it.
  //
  // Clipped to the content, so a region reaching past an edge is drawn to it
  // and not over whatever is beside it.  An edge with no place of its own --
  // a folded roll's pitch with no row -- is drawn to the full height.
  paintSel(ctx) {
    const r = this.selRect()
    if (!r) return

    const m    = this.host.mapOf(this.sel.i)
    const cl   = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
    const to   = (v, dflt) => Number.isNaN(v) ? dflt : cl(v, m.top, m.bottom)
    const time = this.sel.time
    const hue  = this.host.hue ?? PHOSPHOR.cyan
    const x0 = cl(r.x0, m.left, m.right), x1 = cl(r.x1, m.left, m.right)
    const y0 = to(r.y0, m.top), y1 = to(r.y1, m.bottom)

    ctx.fillStyle = time ? T.range : T.band(hue)
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0)
    ctx.strokeStyle = time ? T.rangeEdge : T.bandEdge(hue)
    ctx.lineWidth   = 1
    ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0 - 1, y1 - y0 - 1)
  }


  // --- keys ------------------------------------------------------------------------
  // The keys every editor answers the same way.  True where one was taken; the
  // host's own -- its commands, the loop, a mode of its own -- come first.
  //
  // A drag first, then the selection, and only then the panel: reaching for
  // Escape to drop a selection used to dismiss the whole editor.
  key(e) {
    const k  = e.key
    const i  = this.at
    const on = () => {
      e.preventDefault()
      e.stopPropagation()
      return true
    }

    if (k == 'Escape') {
      if (this.drag) return on() && this.cancel()
      if (!this.count() && !this.sel) return false        // let it bubble

      this.sel = null
      this.clearPicks()
      return on()
    }

    // ...and the grid deletes the SELECTED COMPONENT on Delete, from a
    // listener on the document: without this, an editor with items selected
    // deleted the component out from under itself (see Grid.onKeyDown)
    if (k == 'Delete' || k == 'Backspace') {
      on()
      this.deleteSelected()
      return true
    }

    if (ctrlKey(e)) {
      if (k == 'a' || k == 'A') return on() && (this.selectAll(i), true)
      if (k == 'c' || k == 'C') return on() && (this.copy(), true)
      if (k == 'x' || k == 'X') {
        on()
        this.copy()
        this.deleteSelected()
        return true
      }
      if (k == 'v' || k == 'V') return on() && (this.paste(i), true)
      return false
    }

    const by = this.nudgeBy(e)
    if (by && this.count()) {
      on()
      this.nudge(i, ...by)
      return true
    }

    return false
  }


  // What a copy made is what is selected after it
  pickMade(d) {
    this.picked = d.mades ?? new Map([[d.i, d.made]])
    this.host.redraw()
  }


  // The selection moved by a step, as one edit
  nudge(i, dt, dc) {
    const list = this.now(i)
    const set  = new Set(this.picks(i))
    if (!set.size) return

    this.commit(i, this.moved(list, set, dt, dc), list,
      `nudge ${this.kind.nouns}`)
  }


  // --- the clipboard -------------------------------------------------------------
  // The selection, its times from the earliest at 0
  copy(i = this.at) {
    const take = this.picks(i).map(k => this.now(i)[k])
    if (!take.length) return

    const t0 = Math.min(...take.map(it => it.t))
    this.kind.clip = take.map(it => ({...it, t: it.t - t0}))
  }


  // ...laid down where the host says -- the pointer, or the play head -- on
  // the snap, and left selected
  paste(i = this.at) {
    const clip = this.kind.clip
    if (!clip?.length) return

    const m  = this.host.mapOf(i)
    const t  = Math.max(0, m.snapT(this.host.pasteAt(i), null, Math.round))
    const was = this.now(i)
    const {list, at} = this.add(was, clip.map(it => this.pasted(it, t)))

    this.commit(i, list, was, `paste ${this.kind.nouns}`)
    this.setPicks(i, new Set(at))
  }


  // --- what the kind answers -----------------------------------------------------
  // What a press at `x`, `y` in entry `i` is on: {k, part}, or null
  hit(i, x, y) {return null}

  // Whether an item is inside the region `s`
  inRegion(it, s) {return false}

  // The list with the items in `set` moved by `dt` and `dc`, whole: a new
  // list, the untouched items as they were
  moved(list, set, dt, dc) {return list}

  // ...with `items` added, and where they landed
  add(list, items) {return {list: [...list, ...items], at: []}}

  // A clipboard item put down at `t`
  pasted(it, t) {return {...it, t: t + it.t}}

  // Whether item `k` may be taken out
  removable(list, k) {return true}

  // Whether a cut at `at` would leave something either side of the item, and
  // the list with every struck item cut where it was struck
  cuts(it, at) {return false}
  cutList(list, hit) {return list}

  // A value of the cross axis held to what there is
  clampC(c) {return c}

  // What an arrow moves the selection by, [dt, dc], or null
  nudgeBy(e) {return null}

  // The Draw tool's press on nothing, and a drag of the kind's own (resize,
  // a handle) under way
  startCreate(i, x, y, e) {}
  dragTo(d, x, y, e) {}

  // A double-click in entry `i`, and the pointer over it -- lit where a press
  // would take something, true where that changed (see CurveEdit.hover)
  dbl(e, x, y, i) {}
  hover(i, x, y) {return false}
}
