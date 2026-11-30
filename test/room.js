// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Making room: what has to move for a component to grow (see
// src/components/makeRoom.js).  Pure geometry, so this needs no engine tree --
// it imports the module the grid uses.
//
// A SHRINK moves nothing.  What a grow pushed out stays out, and undo is what
// puts it back.
//
//   node test/room.js
import {makeRoom, clearFor} from '../src/components/makeRoom.js'
import {fail, done} from './lib/check.js'

const CELLS = {x: 96, y: 64}

// A component is a box under a `layout` key now (see engine/layout.js); what
// this file reasons about is still plain cells
const c    = (x, y, width = 2, height = 2) => ({layout: {x, y, width, height}})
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
    d: {...comps.d, ...grow.d},
    a: {layout: {...comps.a.layout, width: 3}}}, 'a', -1, 0, CELLS)

  const ok = show(grow) == show({b: {x: 3, y: 0}, d: {x: 5, y: 0}}) &&
    show(back) == show({})

  if (!ok) fail()
  console.log(`  ${'the row opens up and stays open'.padEnd(44)} ` +
    `${ok ? 'ok' : 'FAILED'} ${show(grow)} then ${show(back)}`)
}



// --- Making room for something being placed ---------------------------------
//
// A component is dragged onto the grid and whatever it lands on parts for it,
// away from the middle of the one under the pointer.  Sideways always, down
// only where sideways will not fit, and neither is a refusal.
const box = (x, y, w = 2, h = 2) => ({x, y, w, h})

const drop = (comps, boxes, anchor, cells = CELLS) =>
  clearFor(comps, [boxes].flat(), anchor, cells)

function room(label, comps, boxes, anchor, want, cells = CELLS) {
  const got = drop(comps, boxes, anchor, cells)
  const ok  = show(got) == show(want)

  if (!ok) fail()
  console.log(`  ${label.padEnd(44)} ${ok ? 'ok' : 'FAILED'} ${show(got)}`)
  if (!ok) console.log(`  ${''.padEnd(44)} wanted ${show(want)}`)
}


console.log('\nparting for a drop')
room('nothing in the way moves nothing', {a: c(0, 0)}, box(8, 8), {x: 9, y: 9},
  {})
// Sideways and down cost the same here, and x takes a tie
room('one in the way gets out of it', {a: c(4, 0)}, box(4, 0), {x: 5, y: 1},
  {a: {x: 6, y: 0}})

// Which side each one goes is decided from the anchor, so the two part rather
// than both being shoved the same way
room('they part around where it landed',
  {l: c(4, 0), r: c(8, 0)}, box(5, 0, 4, 2), {x: 7, y: 1},
  {l: {x: 3, y: 0}, r: {x: 9, y: 0}})

console.log('\nsideways first, whatever it costs')
{
  // A row of three, dropped onto the middle one.  Going down would move one
  // component and going sideways moves two -- and sideways is still what
  // happens, because a preview that changed axis to save a cell would part
  // differently from one drop position to the next.
  const row = {a: c(0, 0), b: c(2, 0), d: c(4, 0)}
  room('the row opens rather than the one dropping',
    row, box(2, 0), {x: 3, y: 1}, {b: {x: 4, y: 0}, d: {x: 6, y: 0}})

  // ...down is what is left when there is no width to open into
  room('down, where there is no room sideways', {a: c(4, 0)}, box(4, 0),
    {x: 5, y: 1}, {a: {x: 4, y: 2}}, {x: 6, y: 64})
}

console.log('\na push is transitive')
room('what a pushed one runs into moves too',
  {a: c(4, 0), b: c(6, 0), d: c(8, 0)}, box(4, 0), {x: 5, y: 1},
  {a: {x: 6, y: 0}, b: {x: 8, y: 0}, d: {x: 10, y: 0}})
// Two rows: only the one that was landed on opens, and it keeps its order --
// a component clearing its neighbour in one jump would come out past it
room('...and the row keeps its order', {a: c(4, 0), b: c(6, 0), d: c(8, 0),
  under: c(4, 2), u2: c(6, 2), u3: c(8, 2)},
  box(4, 0), {x: 5, y: 1},
  {a: {x: 6, y: 0}, b: {x: 8, y: 0}, d: {x: 10, y: 0}})

console.log('\nand refuses where it cannot be done')
{
  // Boxed in on both axes: a column against the top and the left with the grid
  // ending just past it
  const tight = {x: 4, y: 2}
  room('no room on either axis', {a: c(0, 0), b: c(2, 0)}, box(0, 0),
    {x: 1, y: 1}, null, tight)
  room('...and the whole drop is refused, not a half of it',
    {a: c(0, 0), b: c(2, 0)}, box(2, 0), {x: 3, y: 1}, null, tight)
}


done('make room')
