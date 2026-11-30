// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Where a face element SITS: its anchors, and the align/distribute tools that
// move it.
//
// The anchors are the half worth testing hardest, because they are the half
// nothing on screen says out loud: an element attached to one edge is glued to
// it when the component is resized, one attached to both stretches across the
// span, and the picture is identical at the size it was laid out at.  So the
// oracle here is UIView's own resolution at TWO face sizes -- the same one,
// where nothing may move, and a bigger one, where each anchor has to do what it
// claims.
//
//   node test/facelayout.js       (regenerate test/.work first: test/build.sh)
import {join} from 'path'
import {installGlobals, WORK} from './lib/harness.js'
import {check, done} from './lib/check.js'

const w = p => join(WORK, p)
// From the mirror: faceLayout reads PORT_PX out of the engine, and that half
// only imports outside a browser through the stand-ins build.sh puts there
const {anchorsOf, anchorGeom, anchorSet, alignBoxes, packBoxes,
  distributeBoxes, inFace, pxGeometry, freeSpot, clampBox} =
  await import(w('components/faceLayout.js'))
const {PORT_PX} = await import(w('engine/portConfig.js'))

await installGlobals()

const box = (l, t, w, h) => ({l, t, w, h})
const same = (a, b) => a.l == b.l && a.t == b.t && a.w == b.w && a.h == b.h
const show = b => `${b.l},${b.t} ${b.w}x${b.h}`


// UIView.dims for the non-port case, which is what an anchor MEANS.  A second
// copy on purpose: a test that imported the renderer's own arithmetic could not
// catch the renderer and the editor agreeing on the wrong thing.
function resolve(el, face) {
  const has = v => v != null
  const spanW = has(el.l) && has(el.r) ? face.w - el.r - el.l : (el.w ?? 1)
  const spanH = has(el.t) && has(el.b) ? face.h - el.b - el.t : (el.h ?? 1)

  return {
    l: has(el.l) ? el.l : (has(el.r) ? face.w - el.r - spanW : 0),
    t: has(el.t) ? el.t : (has(el.b) ? face.h - el.b - spanH : 0),
    w: spanW, h: spanH,
  }
}


// --- which edges an element is attached to -----------------------------------
{
  const a = anchorsOf({l: 4, t: 6, w: 10, h: 10})
  check('l/t is left and top', a.l && a.t && !a.r && !a.b)

  const b = anchorsOf({r: 0, t: 0, b: 0})
  check('...and r/t/b is three of them', b.r && b.t && b.b && !b.l)

  // The one that a truthiness test gets wrong, and every stretched element in
  // the app is written this way (`l: 0, t: 0, r: 0, b: 0`)
  const z = anchorsOf({l: 0, t: 0, r: 0, b: 0})
  check('zero is an anchor, not the absence of one',
    z.l && z.r && z.t && z.b)

  // A hand-written face can leave an axis with neither, and the renderer draws
  // it at 0 -- so the editor reads that as attached to the near edge rather
  // than inventing a state it cannot express
  const n = anchorsOf({w: 10, h: 10})
  check('neither edge of an axis reads as the near one',
    n.l && n.t && !n.r && !n.b)

  check('nothing at all is left and top', anchorsOf(null).l)
}


// --- the same box, said the way each anchor says it ---------------------------
{
  const face = {w: 200, h: 100}
  const grew = {w: 300, h: 160}
  const b    = box(40, 20, 60, 30)

  const at = edges => {
    const el = anchorGeom(b, edges, face)
    return {el, here: resolve(el, face), there: resolve(el, grew)}
  }

  const left = at({l: true, t: true})
  check('left/top stores l and t alone',
    left.el.l == 40 && left.el.t == 20 &&
    left.el.r === undefined && left.el.b === undefined)
  check('...and nothing moves at the size it was laid out at',
    same(left.here, b), show(left.here))
  check('...and it stays put when the face grows',
    same(left.there, b), show(left.there))

  const right = at({r: true, b: true})
  check('right/bottom stores the distance from those edges',
    right.el.r == 100 && right.el.b == 50 &&
    right.el.l === undefined && right.el.t === undefined,
    `r ${right.el.r} b ${right.el.b}`)
  check('...and nothing moves now either', same(right.here, b), show(right.here))
  check('...and it follows the edge when the face grows',
    right.there.l == 140 && right.there.t == 80 &&
    right.there.w == 60 && right.there.h == 30, show(right.there))

  const both = at({l: true, r: true, t: true, b: true})
  check('both edges store both', both.el.l == 40 && both.el.r == 100 &&
    both.el.t == 20 && both.el.b == 50)
  check('...and the box is still the box', same(both.here, b), show(both.here))
  check('...and it STRETCHES with the face',
    both.there.l == 40 && both.there.t == 20 &&
    both.there.w == 160 && both.there.h == 90, show(both.there))

  // The size an axis goes back to when its far edge is released.  Written even
  // where the anchors derive the span, because releasing one is a gesture and a
  // gesture must not need a size from nowhere.
  check('the size is carried on a stretched axis too',
    both.el.w == 60 && both.el.h == 30)

  // An edge port hangs in the gutter at a negative offset, which is a place the
  // face has no coordinate for -- so it has to survive being re-expressed
  const gutter = anchorGeom(box(204, 40, 8, 8), {r: true, t: true}, face)
  check('an element outside the face keeps its overhang',
    gutter.r == -12 && resolve(gutter, face).l == 204, `r ${gutter.r}`)
}


// --- attaching and releasing --------------------------------------------------
{
  const el = {l: 10, t: 10, w: 20, h: 20}

  check('attaching the far edge keeps the near one',
    (a => a.l && a.r)(anchorSet(el, 'r', true)))
  check('releasing an edge it does not have is nothing',
    anchorSet(el, 'r', false) == null)
  check('attaching one it already has is nothing',
    anchorSet(el, 'l', true) == null)

  // The invariant: an axis always has an edge.  Pressing the last one is
  // refused rather than silently jumping to the other -- so the button stays
  // lit, which is the only thing on screen that can say why nothing happened.
  check('the last edge of an axis is not released',
    anchorSet(el, 'l', false) == null)
  check('...but the first one is, once there are two',
    (a => !a.l && a.r)(anchorSet({...el, r: 5}, 'l', false)))
}


// --- grid units to px ---------------------------------------------------------
{
  const cell = {w: 20, h: 16}

  const el = pxGeometry({l: 2, t: 1.5, w: 3, h: 2}, cell)
  check('a cell box converts to px', el.units == 'px' && el.l == 40 &&
    el.t == 24 && el.w == 60 && el.h == 32, show(el))

  // The anchors it sets stay the ones it sets: converting is not the moment to
  // decide an element is left-anchored after all
  const anch = pxGeometry({r: -0.13, t: 0, b: 0}, cell)
  check('...keeping the anchors it had',
    anch.r == -3 && anch.t == 0 && anch.b == 0 && anch.l === undefined,
    `r ${anch.r}`)

  // A port is a fixed square either way: sized in cells it stretched with the
  // component, and a cell is not square, so it drew as an oval
  const port = pxGeometry({ui: 'port', output: 'signal', r: 0, t: 1}, cell)
  check('a port is a fixed square whatever it was written in',
    port.w == PORT_PX && port.h == PORT_PX, `${port.w}x${port.h}`)
}


// --- align, pack, distribute ---------------------------------------------------
{
  const face = {w: 200, h: 100}

  const boxes = () => [box(10, 10, 20, 20), box(50, 30, 40, 10),
    box(100, 5, 10, 40)]

  // Against the selection, the outermost edge is the reference
  {
    const b = boxes()
    alignBoxes(b, 'left')
    check('align left takes the leftmost edge', b.every(x => x.l == 10))

    const r = boxes()
    alignBoxes(r, 'right')
    check('...and align right the rightmost',
      r.every(x => x.l + x.w == 110))

    const m = boxes()
    alignBoxes(m, 'middle')
    check('...and align middle the selection\'s own centre line',
      m.every(x => x.t + x.h / 2 == 25))
  }

  // Against the face the selection moves as one BLOCK, keeping its layout: what
  // aligns is the group, not each element onto the same edge
  {
    const b = boxes()
    alignBoxes(b, 'right', face)
    check('align right in the face moves the block',
      b[2].l + b[2].w == 200 && b[1].l - b[0].l == 40, show(b[0]))

    const one = [box(30, 30, 20, 20)]
    alignBoxes(one, 'center', face)
    check('...and one element centres in it', one[0].l == 90, show(one[0]))
  }

  // Two questions, opposite ways round: distribute spreads a selection over the
  // room it has, pack takes the room out of it
  {
    const b = [box(0, 0, 20, 10), box(50, 0, 20, 10), box(160, 0, 20, 10)]
    distributeBoxes(b, 'h')
    check('distribute evens the gaps and keeps the ends',
      b[0].l == 0 && b[2].l == 160 && b[1].l == 80, show(b[1]))

    const p = [box(0, 0, 20, 10), box(50, 5, 30, 10), box(160, 0, 10, 10)]
    packBoxes(p, 'h')
    check('pack lays them end to end from the first',
      p[0].l == 0 && p[1].l == 20 && p[2].l == 50)
    check('...and leaves the other axis alone', p[1].t == 5)
  }

  check('two boxes cannot be distributed against themselves',
    !distributeBoxes(boxes().slice(0, 2), 'h'))
  check('...but they can across the face',
    distributeBoxes(boxes().slice(0, 2), 'h', face))
}


// --- what counts as being in the face ------------------------------------------
{
  const face = {w: 200, h: 100}

  check('a box inside the face is in it', inFace(box(10, 10, 20, 20), face))
  check('...one overlapping the edge is too', inFace(box(-5, 10, 20, 20), face))
  check('...and an edge port out in the gutter is NOT',
    !inFace(box(204, 40, 8, 8), face))
  check('...nor is one above the top', !inFace(box(10, -30, 8, 8), face))
}


// Where something added from the toolbar goes.  A click on a button has no
// position, so this is what decides one -- and a PANEL goes to the back of the
// draw order, so one placed on top of an existing element cannot be seen at
// all, which is what this exists to stop.
console.log('\nthe first free space')
{
  const box  = (l, t, w, h) => ({l, t, w, h})
  const face = {w: 200, h: 100}

  check('an empty face gives the corner',
    JSON.stringify(freeSpot([], {w: 40, h: 20}, face)) == '{"x":0,"y":0}')

  // Flush against what is there, rather than on a grid of its own: a second
  // panel lands beside the first instead of a few pixels off it
  const one = freeSpot([box(0, 0, 40, 20)], {w: 40, h: 20}, face)
  check('...and one next to it lands flush',
    one.x == 40 && one.y == 0, JSON.stringify(one))

  // A row full across the top pushes the next one to the row below
  const row = [box(0, 0, 200, 20)]
  const under = freeSpot(row, {w: 40, h: 20}, face)
  check('a full row pushes the next one under it',
    under.x == 0 && under.y == 20, JSON.stringify(under))

  // Nothing may overlap.  Scanned over the whole face, so a hole anywhere is
  // found rather than only one in reading order from the last element.
  const holes = [box(0, 0, 200, 40), box(0, 40, 160, 60)]
  const hole  = freeSpot(holes, {w: 40, h: 60}, face)
  check('a hole further in is still found',
    hole.x == 160 && hole.y == 40, JSON.stringify(hole))

  check('nothing that fits is null',
    freeSpot([box(0, 0, 200, 100)], {w: 40, h: 20}, face) == null)
  check('...as is a box bigger than the room',
    freeSpot([], {w: 400, h: 20}, face) == null)

  // An edge port hangs outside the content box and takes no part in a
  // face-relative layout, so it does not block a spot either (see inFace)
  const port = freeSpot([box(-10, 6, 8, 8)], {w: 40, h: 20}, face)
  check('an edge port out in the gutter blocks nothing',
    port.x == 0 && port.y == 0, JSON.stringify(port))

  // The ROOM is the graph paper, which reaches past the face: a full face does
  // not mean there is nowhere to put the thing, it means it goes OFF the face.
  // Nothing states that preference -- reading order is the preference, which is
  // also why it lands beside the face before it lands under it.
  const paper = {w: 300, h: 260}
  const full  = [box(0, 0, 200, 100)]

  const off = freeSpot(full, {w: 40, h: 20}, paper)
  check('a full face spills off it rather than on top of it',
    off.x == 200 && off.y == 0, JSON.stringify(off))

  const room = freeSpot([box(0, 0, 100, 100)], {w: 40, h: 20}, paper)
  check('...and a face with room in it still fills that first',
    room.x == 100 && room.y == 0, JSON.stringify(room))

  // What is parked out there already is in the way, the same as anything else
  const parked = freeSpot([...full, box(200, 0, 40, 20)], {w: 40, h: 20}, paper)
  check('...clear of whatever is parked there already',
    parked.x == 240 && parked.y == 0, JSON.stringify(parked))

  // ...and under it where that is the only way off it
  const below = freeSpot(full, {w: 40, h: 20}, {w: 200, h: 260})
  check('...or under the face where there is no room beside it',
    below.x == 0 && below.y == 100, JSON.stringify(below))
}


// What stops an element being put where nothing can get it back.  The bound is
// the GRAPH PAPER, which reaches past the face on every side -- an element out
// there is still drawn and still draggable back.  The editor works in FACE px
// -- screen px over the zoom -- so at the 0.3 the zoom bottoms out at, a drag a
// quarter of the way across the screen is 800 of them, and an element out there
// is off the panel: nothing to press on, and the rubber band never reaches it.
// fm4.skwerl had two at -856,-206.
console.log('\nheld on the graph paper')
{
  // A 200x100 face with 40px of paper around it
  const area = {l: -40, t: -40, r: 240, b: 140}
  const at   = b => `${b.l},${b.t}`

  const far = clampBox(box(-856, -206, 50, 20), area)
  check('a drag off the top left comes back to the paper',
    at(far) == '-40,-40', at(far))

  const past = clampBox(box(900, 400, 50, 20), area)
  check('...and one off the bottom right likewise',
    at(past) == '190,120', at(past))

  // The face is NOT the bound: the port strip is out here by rights, and so is
  // anything parked beside the face while a layout is worked out
  const port = box(-PORT_PX, 6, PORT_PX, PORT_PX)
  check('an edge port is left where it is',
    same(clampBox(port, area), port), show(clampBox(port, area)))

  const beside = box(-30, 110, 50, 20)
  check('...as is one parked off the face, on the paper',
    same(clampBox(beside, area), beside), show(clampBox(beside, area)))

  const on = box(20, 30, 50, 20)
  check('...as is anything already on the face',
    same(clampBox(on, area), on), show(clampBox(on, area)))

  // The size is the element's own business -- only where it sits is held
  const big = clampBox(box(-900, 0, 400, 20), area)
  check('a box wider than the paper keeps its size',
    big.w == 400 && big.l == -40, show(big))
}


done('facelayout')
