// Making room: what has to move for a component to grow (see
// src/components/makeRoom.js).  Pure geometry, so this needs no engine tree --
// it imports the module the grid uses.
//
// A SHRINK moves nothing.  What a grow pushed out stays out, and undo is what
// puts it back.
//
//   node test/room.js
import {makeRoom} from '../src/components/makeRoom.js'
import {fail, done} from './lib/check.js'

const CELLS = {x: 96, y: 64}

const c    = (x, y, width = 2, height = 2) => ({x, y, width, height})
const show = o => o == null ? 'refused' : JSON.stringify(o)


function check(label, comps, id, dx, dy, want, cells = CELLS) {
  const got = makeRoom(comps, id, dx, dy, cells)
  const ok  = show(got) == show(want)

  if (!ok) fail()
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
check('moves nothing at all', row(), 'a', -1, 0, {})
check('...whatever is beside it', {a: c(0, 0), b: c(2, 0), d: c(4, 0)},
  'a', -1, 0, {})
check('...on either axis', {a: c(0, 0), b: c(0, 2)}, 'a', 0, -1, {})

// A component pushed against the far edge cannot be pushed further, but pulling
// one in from it is never refused: there is nothing to fit.
check('and is never refused for want of room',
  {a: c(90, 0), b: c(92, 0), d: c(94, 0)}, 'a', -1, 0, {})


// What the push has to be: a grow and the shrink after it leave the grower
// where it started and everything it pushed where the push left it.
console.log('\nwhat a grow pushed stays pushed')
{
  const comps = {a: c(0, 0), b: c(2, 0), d: c(4, 0)}
  const grow  = makeRoom(comps, 'a', 1, 0, CELLS)
  const back  = makeRoom({...comps, b: {...comps.b, ...grow.b},
    d: {...comps.d, ...grow.d}, a: {...comps.a, width: 3}}, 'a', -1, 0, CELLS)

  const ok = show(grow) == show({b: {x: 3, y: 0}, d: {x: 5, y: 0}}) &&
    show(back) == show({})

  if (!ok) fail()
  console.log(`  ${'the row opens up and stays open'.padEnd(44)} ` +
    `${ok ? 'ok' : 'FAILED'} ${show(grow)} then ${show(back)}`)
}


done('make room')
