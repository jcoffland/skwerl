// A Beat Seq selection: which steps are picked, in which lanes.
//
// `Map<lane, Set<step>>` -- the same shape the lane view keeps its picked
// points in (see ui/LaneView.vue), and for the same reason: one selection
// spanning the STACK rather than a span on one lane, so a band reaches across
// lanes, a Delete over it takes all of it, and a copy carries the block it
// looks like.  It replaced a `{from, to}` on one lane, which could say none of
// those things.
//
// A cell is a (lane, step) pair and nothing else.  What one HOLDS -- a
// velocity, a gate length, whatever a bank has at that step -- is the data's
// business (see engine/seqData.js); nothing here reads a value.
//
// Every function answers a NEW map and mutates nothing it was given.  A band is
// rebuilt from the selection its gesture started with on every pointer move, so
// one that shared its Sets would extend the very selection the gesture has to
// be able to abandon.

export const copyPicks = m => new Map([...m].map(([k, s]) => [k, new Set(s)]))


export function pickCount(m) {
  let n = 0
  for (const s of m.values()) n += s.size

  return n
}


export const pickHas = (m, lane, step) => !!m.get(lane)?.has(step)


// One cell in or out, which is what a Ctrl-click does.  A lane left with
// nothing picked in it goes, so an empty selection is an empty map and not a
// map of empty sets.
export function pickToggle(m, lane, step) {
  const next = new Map(m)
  const set  = new Set(next.get(lane))

  if (!set.delete(step)) set.add(step)
  if (set.size) next.set(lane, set)
  else next.delete(lane)

  return next
}


// Every cell of the rectangle between two corners, added to `m`.  Both the band
// and a Shift-click's range are this: a box over (lane, step), which is the
// only order a stack of lanes has.
//
// `steps(lane)` says how long that lane is, so a box dragged past the end of a
// short lane picks what is there and stops -- the corner stays where the
// pointer put it, since the lanes beside it may well be longer.
export function pickBox(m, a, b, steps) {
  const next = new Map(m)
  const l0   = Math.min(a.lane, b.lane), l1 = Math.max(a.lane, b.lane)
  const c0   = Math.min(a.step, b.step), c1 = Math.max(a.step, b.step)

  for (let li = l0; li <= l1; li++) {
    const end = Math.min(c1, steps(li) - 1)
    if (end < c0) continue

    const set = new Set(next.get(li))
    for (let c = c0; c <= end; c++) set.add(c)
    next.set(li, set)
  }

  return next
}


// The cells a gesture on one of them CARRIES: the whole selection where that
// cell is in it, else that cell alone.  One rule for the copy drag and for a
// value written over the selection, which is what makes a Ctrl-drag copy
// exactly what a Delete would clear (cf. curveEdit.runOf).
export const pickRun = (m, lane, step) =>
  pickHas(m, lane, step) ? copyPicks(m) : new Map([[lane, new Set([step])]])


// The corner the selection starts at and how far it reaches, or null when
// nothing is picked.  What the clipboard keeps its cells relative to, so a
// block cut from two lanes at step 12 pastes as two lanes wherever it lands.
export function pickBounds(m) {
  let l0 = Infinity, l1 = -Infinity, c0 = Infinity, c1 = -Infinity

  for (const [li, set] of m)
    for (const c of set) {
      if (li < l0) l0 = li
      if (l1 < li) l1 = li
      if (c < c0)  c0 = c
      if (c1 < c)  c1 = c
    }

  return l1 < l0 ? null
    : {lane: l0, step: c0, lanes: l1 - l0 + 1, steps: c1 - c0 + 1}
}


// Whatever is still there, for a selection outliving the lanes it named -- a
// lane deleted under it, or a stack shrunk by an undo
export function pickTrim(m, lanes, steps) {
  const next = new Map

  for (const [li, set] of m) {
    if (lanes <= li) continue
    const keep = new Set([...set].filter(c => c < steps(li)))
    if (keep.size) next.set(li, keep)
  }

  return next
}
