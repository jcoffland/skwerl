// Making room: what has to move for a component to grow, and move back when it
// shrinks (see src/components/makeRoom.js).  Pure geometry, so this needs no
// engine tree -- it imports the module the grid uses.
//
//   node test/room.js
import {makeRoom} from '../src/components/makeRoom.js'

const CELLS = {x: 96, y: 64}

let failed = 0
const c    = (x, y, width = 2, height = 2) => ({x, y, width, height})
const show = o => o == null ? 'refused' : JSON.stringify(o)


function check(label, comps, id, dx, dy, want, cells = CELLS) {
  const got = makeRoom(comps, id, dx, dy, cells)
  const ok  = show(got) == show(want)

  if (!ok) failed++
  console.log(`  ${label.padEnd(44)} ${ok ? 'ok' : 'FAILED'} ${show(got)}`)
  if (!ok) console.log(`  ${''.padEnd(44)} wanted ${show(want)}`)
}


// `far` is a gap away, so it stays put wherever `b` is pushed
const row = () => ({a: c(0, 0), b: c(2, 0), far: c(8, 0)})

console.log('what moves')
check('nothing in the way', {a: c(0, 0)}, 'a', 1, 0, {})
check('the neighbour it touches', row(), 'a', 1, 0, {b: {x: 3, y: 0}})
check('and whatever THAT touches', {a: c(0, 0), b: c(2, 0), d: c(4, 0)},
  'a', 1, 0, {b: {x: 3, y: 0}, d: {x: 5, y: 0}})
check('not one that only shares a column', {a: c(0, 2), b: c(2, 0)},
  'a', 1, 0, {})
check('two cells reach across a one cell gap', {a: c(0, 0), b: c(3, 0)},
  'a', 2, 0, {b: {x: 5, y: 0}})
check('...where one cell does not', {a: c(0, 0), b: c(3, 0)}, 'a', 1, 0, {})
check('downwards, the same way', {a: c(0, 0), b: c(0, 2)}, 'a', 0, 1,
  {b: {x: 0, y: 3}})

console.log('\nwhere it will not fit, nothing moves')
check('the grower is against the edge', {a: c(0, 0), b: c(94, 0)}, 'b', 1, 0,
  null)
check('one it would push is', {a: c(90, 0), b: c(92, 0), d: c(94, 0)},
  'a', 1, 0, null)
check('...or the bottom of the grid', {a: c(0, 62)}, 'a', 0, 1, null)

console.log('\nshrinking')
check('pulls back what growing pushed', row(), 'a', -1, 0, {b: {x: 1, y: 0}})


// The property the whole thing rests on: a grow and the matching shrink leave
// the layout exactly as it was, whatever was in the way.
const apply = (comps, moves, id, dx, dy) => {
  const out = {}
  for (const [cid, o] of Object.entries(comps))
    out[cid] = {...o, ...(moves[cid] || {})}

  out[id].width  += dx
  out[id].height += dy
  return out
}

console.log('\ngrow, then shrink, is the identity')

for (const [label, comps, id, dx, dy] of [
  ['a row of three', {a: c(0, 0), b: c(2, 0), d: c(4, 0)}, 'a', 1, 0],
  ['one of them a gap away', {a: c(0, 0), b: c(2, 0), far: c(8, 0)}, 'a', 1, 0],
  ['a column', {a: c(0, 0), b: c(0, 2), d: c(0, 4)}, 'a', 0, 1],
  ['a row with one above it', {a: c(0, 0), b: c(2, 0), up: c(2, 2), d: c(4, 0)},
    'a', 1, 0],
]) {
  const grown = apply(comps, makeRoom(comps, id, dx, dy, CELLS), id, dx, dy)
  const back  = apply(grown, makeRoom(grown, id, -dx, -dy, CELLS), id, -dx, -dy)
  const ok    = JSON.stringify(back) == JSON.stringify(comps)

  if (!ok) failed++
  console.log(`  ${label.padEnd(44)} ${ok ? 'ok' : 'FAILED'}`)
  if (!ok) console.log(`    ${JSON.stringify(back)}`,
    `\n    ${JSON.stringify(comps)}`)
}

console.log(failed ? `\nmake room: ${failed} FAILED` : '\nmake room ok')
process.exit(failed ? 1 : 0)
