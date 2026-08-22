// A component that grows a strip at a time as its inputs are wired.
//
// Every strip is allocated from the start -- up to `max`, all its ports and all
// its buffers -- so growing is a UI change and nothing else: no port set moves,
// no node is rebuilt, and the DSP already skips a channel nothing is wired to.
// What the count decides is how much of the FACE is shown and how big the
// footprint is.  A strip nobody has reached yet costs a branch per block.
//
// The count lives in `config.data`, so it persists with the project and moves
// through the undoable `edit` command like any other setting.
//
//   grow: {count: 'strips', port: 'audio', max: 32, x: 1, base: 1}
//
// `port` names the port whose wiring reveals the next strip, and `x`/`y` is
// how many cells each one adds -- which axis also decides which way the
// neighbours are pushed (see makeRoom.js).  A fraction shares a cell between
// strips: an Automation lane is 0.5, so two of them are a row.  `base` is what
// the component is before any of them, for the part that is always there: a
// console's master strip, which is anchored to the far edge and so needs no
// strip of its own.
//
// `side: 'output'` grows on a wired OUTPUT instead -- an Automation lane is
// revealed by patching it somewhere, not by feeding it.  Only which end of a
// connection counts changes; everything else here is the same either way.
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


// A strip's own elements show while it is within the count; one spare port
// shows past it, because that is what there is to wire to reach the next one.
export function growShown(comp, ui) {
  const g = comp?.grow
  if (!g || ui.grow == undefined) return true

  const n = growCount(comp)
  if (ui.grow < n) return true

  return !!ui.spare && ui.grow == n && n < g.max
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


// Which end of a connection reveals a strip: `wired` is {in, out}, the sets of
// the component's connected port names on each side (see Grid.wired).
export const growWires = (g, wired) =>
  g?.side == 'output' ? wired?.out : wired?.in


// A channel with nothing on it: drawn, but reading as inactive.  The count only
// shrinks from the top, so unwiring one in the middle leaves a hole, and a hole
// has to say so.
//
// Only the controls dim -- the port stays as it was, since it is where the wire
// that would bring the strip to life goes.
export function growDim(comp, ui, wired) {
  const g = comp?.grow
  if (!g || ui.grow == undefined || ui.ui == 'port') return false

  return !growWires(g, wired)?.has(g.port + ui.grow)
}


export function growCount(comp) {
  const g = comp?.grow
  if (!g) return 0

  return Math.max(1, Math.min(g.max, Math.round(comp.data?.[g.count] ?? 1)))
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


// The count after wiring `port`: one more when it is the spare, else 0 for no
// change.  A component already at `max` has no spare to wire.
export function growOn(comp, port) {
  const g = comp?.grow
  if (!g) return 0

  const n = growCount(comp)
  return growIndex(comp, port) == n && n < g.max ? n + 1 : 0
}


// The count after unwiring: the highest strip still connected, never none.  0
// for no change.  `cons` is the whole connection list; `id` whose it is.
export function shrinkOff(comp, cons, id) {
  const g = comp?.grow
  if (!g) return 0

  const out = g.side == 'output'
  let top = 0
  for (const con of cons)
    if ((out ? con.srcID : con.dstID) == id) {
      const i = growIndex(comp, out ? con.srcPort : con.dstPort)
      if (top < i + 1) top = i + 1
    }

  const n = Math.max(1, Math.min(g.max, top))
  return n < growCount(comp) ? n : 0
}
