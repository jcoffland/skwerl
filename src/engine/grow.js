// A component that grows a strip at a time as its inputs are wired.
//
// What is here is what the count DECIDES: how much of the face is shown and how
// big the footprint is.  What each strip is made of, and when it comes into
// being, is strips.js -- a strip is built when it is counted, plus the one spare
// whose port is the reach for the next (see `stripsFor`).
//
// The count lives in `config.data`, so it persists with the project and moves
// through the undoable `edit` command like any other setting.
//
//   grow: {count: 'strips', port: 'audio', max: 32, x: 1, base: 1}
//
// `port` names the port whose wiring reveals the next strip, and `x`/`y` is
// how many cells each one adds -- which axis also decides which way the
// neighbours are pushed (see makeRoom.js; a shrink pushes nothing back, and
// what a grow pushed out stays out).  A fraction shares a cell between strips:
// an Automation lane is 0.5, so two of them are a row.  `base` is what the
// component is before any of them, for the part that is always there: a
// console's master strip, which is anchored to the far edge and so needs no
// strip of its own.
//
// `side: 'output'` grows on a wired OUTPUT instead -- an Automation lane is
// revealed by patching it somewhere, not by feeding it.  Only which end of a
// connection counts changes; everything else here is the same either way.
//
// `explicit: true` takes the wiring out of it: the count is changed by asking
// (see Grid.insStrip and delStrip), never by reaching a port -- so there is no
// spare, and a Beat Seq lane is added and deleted where it is edited.  Only the
// footprint side of this file applies to one: what it holds is what shows.
//
// How many strips there ARE is not decided here.  A strip exists while
// something refers to it -- a wire, a compound's face, or data it holds -- and
// that walk lives with the strips (see strips.js, settleStrips).  What is here
// is what a COUNT then means: what shows, how big it is, and what a pointer is
// over.
//
// The grown axis belongs to the count: `growSize` recomputes it, so the resize
// grip leaves it alone and only moves the other one (see ResizeGridAction).
//
// Every face element carries the strip it belongs to as `grow`; the one that
// reveals the next carries `spare`.  An element with no `grow` is always shown,
// which is what makes the master strip nothing special.
//
// A spare belongs to a strip that does not exist yet, so where it is drawn is
// not always where it will be: `spareUI` is the geometry it takes until then.
// An Automation lane's port sits on its own lane, and waits at the bottom of the
// last one while it is still the spare -- otherwise it would be drawn a lane
// below the box, where the component clips it.
//
// `soloUI` is for the other end of the same problem: where strips share a cell,
// the only strip there is has a whole one to itself, so an Automation with one
// lane fills its row instead of leaving half of it empty.  It is the geometry an
// element takes while the count is 1, and it wins over `spareUI` -- a spare
// shown beside the only strip is placed by what that strip leaves.


// A size held inside a component's resize range.  A corner the range does not
// name is NO LIMIT that way, not a limit of `undefined` -- destructuring the
// four and clamping with them turned a range of `{}` into a width of NaN, and a
// component sized NaN draws as nothing and takes the layout with it.
//
// Whoever clamps a component's size goes through here: the worker on the size a
// project arrives with (AudioComponent), and the grid on the size a grip is
// being dragged to (ResizeGridAction).
export function clampSize(resize, w, h) {
  // Anything that is not a number is nothing said.  `null` especially: it is
  // finite as far as isFinite is concerned (it reads as 0), so a maximum of
  // null clamped every component down to one cell.
  const num = v => {
    const n = Math.round(Number(v))
    return v == null || v === '' || !Number.isFinite(n) ? undefined : n
  }

  const one = (v, lo, hi) => {
    const min = Math.max(1, num(lo) ?? 1)
    const max = num(hi)
    const at  = num(v) ?? min

    // The floor wins a range whose ends cross, rather than answering NaN
    return Math.max(min, max == undefined ? at : Math.min(at, max))
  }

  return {
    width:  one(w, resize?.minX, resize?.maxX),
    height: one(h, resize?.minY, resize?.maxY),
  }
}


// Which end of a connection reveals a strip: `wired` is {in, out}, the sets of
// the component's connected port names on each side (see Grid.wired).
export const growWires = (g, wired) =>
  g?.side == 'output' ? wired?.out : wired?.in


// A strip's own elements show while it is within the count; one spare port
// shows past it, because that is what there is to wire to reach the next one.
//
// Not before it is any use, though: the spare is the reach for the strip AFTER
// the last one, so while the last one is still free there is nothing to reach
// for.  A component dropped on the grid is one port, not one and a spare.
export function growShown(comp, ui, wired) {
  const g = comp?.grow
  if (!g || ui.grow == undefined) return true

  const n = growCount(comp)
  if (ui.grow < n) return true
  if (!ui.spare || ui.grow != n || g.max <= n) return false

  return !!growWires(g, wired)?.has(g.port + (n - 1))
}


// Showing as the spare: the reach for the strip past the last one
export const growSpare = (comp, ui) =>
  !!comp?.grow && ui.grow != undefined && ui.grow == growCount(comp)


// Showing as the only strip there is, which may not be drawn as the first of
// several would be (see `soloUI` above)
export const growSolo = comp => !!comp?.grow && growCount(comp) == 1


// The element as it is drawn: itself, unless it is a spare or the only strip's
// and carries geometry for either (see `spareUI` and `soloUI` above)
export const growEl = (comp, ui) => {
  const spare = ui.spareUI && growSpare(comp, ui) ? ui.spareUI : null
  const solo  = ui.soloUI  && growSolo(comp)      ? ui.soloUI  : null

  return spare || solo ? {...ui, ...spare, ...solo} : ui
}


// A channel with nothing on it: drawn, but reading as inactive.  A strip in the
// MIDDLE outlives the wire that made it -- what holds the count is the highest
// strip anything refers to, so everything under that stays whether it is wired
// or not (see strips.js, settleStrips).  A hole is an ordinary thing to be in,
// and it has to say so.
//
// This reads the WIRES alone, not the references: a lane holding a curve but no
// wire is still a lane with nothing coming out of it, which is the thing worth
// showing.
//
// Only the controls dim -- the port stays as it was, since it is where the wire
// that would bring the strip to life goes.
export function growDim(comp, ui, wired) {
  const g = comp?.grow
  if (!g || g.explicit || ui.grow == undefined || ui.ui == 'port') return false

  return !growWires(g, wired)?.has(g.port + ui.grow)
}


export function growCount(comp) {
  const g = comp?.grow
  if (!g) return 0

  return Math.max(1, Math.min(g.max, Math.round(comp.data?.[g.count] ?? 1)))
}


// Whether this component's strips are created rather than revealed
export const isExplicit = comp => !!comp?.grow?.explicit


// How many strips a component HOLDS, as against how many it counts: one more
// than the count where a strip is revealed by wiring, since the spare has to
// have a port to be reached by.  A strip is only built once it is one of these
// (see strips.js), so this is what decides the cost of a component -- its
// buffers, its face elements and its share of a saved project.
export const stripsFor = comp => {
  const n = growCount(comp)
  return isExplicit(comp) ? n : Math.min(comp.grow.max, n + 1)
}


// The footprint `n` strips need.  Only the axis it grows on is decided here; the
// other is whatever the component already is.  Rounded up, since a strip may be
// a fraction of a cell and a footprint is whole cells whatever is inside it: an
// odd number of Automation lanes leaves half a row empty rather than half a lane
// outside the box.
export function growSize(comp, n) {
  const g    = comp.grow
  const base = g.base ?? 0

  return {
    width:  g.x ? Math.ceil(base + n * g.x) : comp.width,
    height: g.y ? Math.ceil(base + n * g.y) : comp.height,
  }
}


// Which strip a point inside the component's box is over, or -1 where it is
// over none.  `at` is a fraction of the box on each axis, so the caller need
// not know what the grid's zoom is doing.
//
// The strips start at the near edge and run in order, so the cell is the whole
// of it.  `base` is not subtracted: the part of a component that is not a strip
// is at the FAR edge (a console's master), which is past the last strip and so
// out of range already.
export function growHit(comp, at) {
  const g = comp?.grow
  if (!g) return -1

  const cells = g.x ? at.x * comp.width : at.y * comp.height
  const i     = Math.floor(cells / (g.x || g.y))

  return 0 <= i && i < growCount(comp) ? i : -1
}


// Which strip a port belongs to, or -1 for one that is not a strip's
export function growIndex(comp, port) {
  const g = comp?.grow
  if (!g || typeof port != 'string' || !port.startsWith(g.port)) return -1

  // The index has to be there: `Number('')` is 0, which would read the port a
  // strip's are named after as strip 0
  const at = port.slice(g.port.length)
  if (!/^\d+$/.test(at)) return -1

  return Number(at)
}




