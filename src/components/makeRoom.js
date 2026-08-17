// Shifting components out of the way of one that is growing, and back again
// when it shrinks.  Pure geometry in grid cells, so it can be reasoned about --
// and tested -- without a grid.
//
// A component grows along one axis.  Everything it would run into moves by the
// same amount, and so does whatever THAT would run into: the push is transitive
// or it just relocates the overlap.  Shrinking is the same walk with the sign
// flipped, which is what makes growing and shrinking again the identity -- the
// set that moves is decided from the geometry before the change either way.
//
// Contact is a gap smaller than the step, measured along the growth axis, with
// an overlap across it.  A component with room to spare does not move: "push
// what is in the way", not "insert a column".
//
// `cells` is the grid being worked in -- the caller's, since a compound's
// canvas is not the project's -- and nothing here imports it, which is what
// keeps this testable on its own.

// A component's box, in the {x, y, w, h} the maths here wants
const boxOf = c => ({x: c.x, y: c.y, w: c.width, h: c.height})


// Do these overlap across `axis` -- i.e. could one be in the other's way?
const acrossOf = (a, b, axis) => axis == 'x'
  ? a.y < b.y + b.h && b.y < a.y + a.h
  : a.x < b.x + b.w && b.x < a.x + a.w


// Gap from a's far edge to b's near edge along `axis`, negative if b is behind
const gapOf = (a, b, axis) => axis == 'x'
  ? b.x - (a.x + a.w) : b.y - (a.y + a.h)


// Which components a change of `step` cells reaches, transitively.  `step` is
// signed but only its size decides contact: a shrink pulls back exactly what
// the matching grow pushed.
function touched(boxes, id, step, axis) {
  const reach = Math.abs(step)
  const set   = new Set([id])
  const queue = [id]

  while (queue.length) {
    const from = boxes[queue.shift()]

    for (const [cid, box] of Object.entries(boxes)) {
      if (set.has(cid)) continue

      const gap = gapOf(from, box, axis)
      if (0 <= gap && gap < reach && acrossOf(from, box, axis)) {
        set.add(cid)
        queue.push(cid)
      }
    }
  }

  set.delete(id)
  return set
}


// Where everything has to go for `id` to change size by (dx, dy).  Returns the
// moves as {id: {x, y}} -- empty when nothing is in the way -- or null when
// they will not fit, which is the caller's cue to refuse the whole edit.
//
// Only what moves is returned; the grower resizes itself.
export function makeRoom(comps, id, dx, dy, cells) {
  if (!comps[id] || (!dx && !dy)) return {}
  if (dx && dy) throw new Error('makeRoom: one axis at a time')

  const axis  = dx ? 'x' : 'y'
  const step  = dx || dy
  const boxes = {}
  for (const [cid, c] of Object.entries(comps)) boxes[cid] = boxOf(c)

  const moves = {}

  for (const cid of touched(boxes, id, step, axis)) {
    const c = comps[cid]
    const at = {x: c.x, y: c.y, [axis]: c[axis] + step}

    // The far edge is the one a push runs out of grid on; the near edge is
    // where a pull would run off the top or the left.
    if (at.x < 0 || at.y < 0) return null
    if (cells.x < at.x + c.width || cells.y < at.y + c.height) return null

    moves[cid] = at
  }

  // The grower itself has to fit, growing or not
  const g = comps[id]
  if (cells.x < g.x + g.width + dx || cells.y < g.y + g.height + dy) return null

  return moves
}
