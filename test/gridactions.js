// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Dragging and resizing a component, driven without a browser.
//
// A grid action is a plain class over a small surface -- `components`, a
// selection, a couple of measurements and `command` -- so the whole gesture can
// be run here: press, move, release, and what it emits.
//
// Written because nothing else could catch what broke the grid when the box
// moved under `comp.layout`: a component read where a BOX was expected reads
// four undefineds, and undefined arithmetic is NaN, which reaches the DOM as
// `<rect x="NaN">` and stops every drag.  The suite never mounts a component,
// so this is the only side of the grid it can see -- and NaN is exactly the
// kind of thing a check can be blunt about.
//
//   node test/gridactions.js      (regenerate test/.work first: test/build.sh)
import {join} from 'path'
import {installGlobals, WORK} from './lib/harness.js'
import {check, same, done} from './lib/check.js'

await installGlobals()

const w = p => join(WORK, p)
const {default: MoveGridAction}   = await import(w('components/MoveGridAction.js'))
const {default: ResizeGridAction} = await import(w('components/ResizeGridAction.js'))
const {default: DragGridAction}   = await import(w('components/DragGridAction.js'))
const {clearFor}    = await import(w('components/makeRoom.js'))
const {layoutOf, previewMoves} = await import(w('engine/layout.js'))
const {configFor}   = await import(w('engine/faces.js'))

const CELL  = 85
const CELLS = {x: 96, y: 64}


// A grid, as much of one as an action touches
function grid(comps) {
  const g = {
    components: comps,
    graph: {components: comps, connections: []},
    selection: new Set(),
    gridSize: CELL,
    scaledGridSize: CELL,
    sent: [],

    command(cmd, data) {g.sent.push({cmd, data})},
    message(m) {g.sent.push({cmd: 'message', data: m})},
    nearest: e => ({x: Math.round(e.clientX / CELL) * CELL,
      y: Math.round(e.clientY / CELL) * CELL}),
    cellAt: e => ({x: Math.round(e.clientX / CELL),
      y: Math.round(e.clientY / CELL)}),

    canPlaceComponent(bb, skip) {
      const held = skip instanceof Set ? id => skip.has(id) : id => id == skip

      for (const [id, c] of Object.entries(comps)) {
        const o = layoutOf(c)
        if (held(id)) continue
        if (bb.x < o.x + o.width && o.x < bb.x + bb.width &&
            bb.y < o.y + o.height && o.y < bb.y + bb.height) return false
      }

      return true
    },

    pushFor(ids, boxes, anchor) {
      const rest = {}
      for (const [id, c] of Object.entries(comps)) if (!ids.has(id)) rest[id] = c
      return clearFor(rest, boxes, anchor, CELLS)
    },
  }

  return g
}


// A component with a box, the way one arrives from a face (see faces.buildFace)
const at = (type, x, y) => {
  const c = configFor(type)
  c.layout = {...c.layout, x, y}
  return c
}


// Every number a box holds, over every component: the check that would have
// caught this on the day.  `undefined` counts as bad -- a box with no `x` draws
// at NaN exactly as one holding NaN does.
const finite = comps => Object.entries(comps).flatMap(([id, c]) => {
  const box = layoutOf(c)
  return ['x', 'y', 'width', 'height']
    .filter(k => !Number.isFinite(box[k]))
    .map(k => `${id}.${k}=${box[k]}`)
})

const press = (a, x, y) => a.onStart({clientX: x, clientY: y})


console.log('dragging a component')
{
  const comps = {a: at('FilterSVF', 2, 2), b: at('Constant', 20, 20)}
  const g     = grid(comps)
  g.selection = new Set(['a'])

  const move = new MoveGridAction(g, 'a')
  press(move, 2 * CELL, 2 * CELL)

  same('the press remembers where it started',
    [move.comps.a.startX, move.comps.a.startY], [2, 2])

  move.onMove({clientX: 6 * CELL, clientY: 4 * CELL})

  same('...and the move takes it there',
    [layoutOf(comps.a).x, layoutOf(comps.a).y], [6, 4])
  same('nothing is NaN half way through', finite(comps), [])

  move.onEnd({clientX: 6 * CELL, clientY: 4 * CELL})

  const cmd = g.sent.find(s => s.cmd == 'mov-comps')
  check('the drop is one mov-comps', !!cmd)
  same('...saying where it came from and went',
    [cmd.data.a.startX, cmd.data.a.startY, cmd.data.a.endX, cmd.data.a.endY],
    [2, 2, 6, 4])
  same('and every box is still a number', finite(comps), [])
}


console.log('\n...and putting it back')
{
  const comps = {a: at('FilterSVF', 3, 3)}
  const g     = grid(comps)
  g.selection = new Set(['a'])

  const move = new MoveGridAction(g, 'a')
  press(move, 3 * CELL, 3 * CELL)
  move.onMove({clientX: 9 * CELL, clientY: 9 * CELL})
  move.onCancel()

  same('Esc leaves it where it was',
    [layoutOf(comps.a).x, layoutOf(comps.a).y], [3, 3])
  check('and nothing was committed', !g.sent.some(s => s.cmd == 'mov-comps'))
}


console.log('\npushing a neighbour out of the way')
{
  // b sits exactly where a is being dragged, so it has to part
  const comps = {a: at('FilterSVF', 0, 0), b: at('FilterSVF', 6, 0)}
  const g     = grid(comps)
  g.selection = new Set(['a'])

  const move = new MoveGridAction(g, 'a')
  press(move, 0, 0)
  move.onMove({clientX: 6 * CELL, clientY: 0})

  check('the neighbour is pushed', !!move.pushed.b)
  check('...to somewhere real',
    Number.isFinite(move.pushed.b?.x) && Number.isFinite(move.pushed.b?.y))
  same('and no box went NaN', finite(comps), [])
}


console.log('\ndropping a new one on top of something')
{
  // What the palette drag does: a component that is not in the graph yet,
  // carried over one that is
  const comps = {a: at('FilterSVF', 6, 0)}
  const g     = grid(comps)
  g.pendingComp = at('FilterSVF', 0, 0)
  g.newCompID   = () => 'new'
  g.allocID     = () => id => id

  const drag = new DragGridAction(g, true)
  press(drag, 0, 0)
  drag.onMove({clientX: 6 * CELL, clientY: 0})

  check('the one in the way is pushed', !!drag.pushed.a)
  check('...to somewhere real', Number.isFinite(drag.pushed.a?.x))

  // ...and the PREVIEW is what the grid draws: the push has to land on the
  // box, not on the component, or every pushed component draws where it was
  const shown = previewMoves({...comps, ...drag.components}, drag.pushed)

  same('the preview shows it moved',
    layoutOf(shown.a).x, drag.pushed.a.x)
  check('...with the rest of its box intact',
    layoutOf(shown.a).width == layoutOf(comps.a).width)
  same('and the graph itself has not moved', layoutOf(comps.a).x, 6)
}


console.log('\na Ctrl copy waits for the drag to leave the cell')
{
  // b is right next to a, so a copy taken on the press would shove it aside
  // before the pointer had gone anywhere
  const comps = {a: at('FilterSVF', 0, 0), b: at('FilterSVF', 2, 0)}
  const g     = grid(comps)
  g.selection = new Set(['a'])
  g.allocID   = () => {let n = 0; return () => `copy${++n}`}

  const drag = new DragGridAction(g, false, 'a')
  press(drag, 0, 0)
  drag.onMove({clientX: 0, clientY: 0})

  same('the press alone copies nothing', Object.keys(drag.components), [])
  same('...and pushes nothing', Object.keys(drag.pushed), [])
  check('...so there is no drag outline', !drag.moved)

  drag.onMove({clientX: 4 * CELL, clientY: 0})

  same('a cell out and the copy is taken', Object.keys(drag.components).length, 1)
  check('...where the pointer is', Object.values(drag.components)
    .every(c => layoutOf(c).x == 4))
  check('...and it is a drag to look at', drag.moved)

  // Back where it started: the copy follows, but the release is a toggle
  drag.onMove({clientX: 0, clientY: 0})
  check('back on the original it is not', !drag.moved)

  g.toggleSelect = id => g.sent.push({cmd: 'toggle', data: id})
  drag.onEnd({clientX: 0, clientY: 0})

  same('and the release toggles the selection instead of copying',
    g.sent.map(s => s.cmd), ['toggle'])
}


console.log('\nresizing one')
{
  const comps = {a: at('Console', 1, 1)}
  const g     = grid(comps)
  const box   = layoutOf(comps.a)
  const was   = {...box}

  const rsz = new ResizeGridAction(g, 'a')
  press(rsz, (1 + was.width) * CELL, (1 + was.height) * CELL)

  same('the grip remembers the size it started at',
    [rsz.start.w, rsz.start.h], [was.width, was.height])

  rsz.onMove({clientX: (1 + was.width + 2) * CELL,
    clientY: (1 + was.height + 2) * CELL})

  // Which axis the grip may move is whichever the strip count does NOT
  // (see engine/grow.js, growSize)
  const grown = comps.a.grow?.x ? 'width' : 'height'
  const free  = grown == 'width' ? 'height' : 'width'

  check(`it got bigger on ${free}`, was[free] < box[free],
    `${was[free]} -> ${box[free]}`)
  same('nothing is NaN', finite(comps), [])

  rsz.onEnd({clientX: (1 + was.width + 2) * CELL,
    clientY: (1 + was.height + 2) * CELL})

  const cmd = g.sent.find(s => s.cmd == 'rsz-comp')
  check('the release is one rsz-comp', !!cmd)
  check('...with the old size and the new',
    Number.isFinite(cmd?.data.width) && Number.isFinite(cmd?.data.height) &&
    cmd?.data.oldWidth == was.width && cmd?.data.oldHeight == was.height)

  // ...and the grown one is left to the count: growSize would put it back
  // anyway, so the grip never touches it
  same(`the ${grown} is left to the count`, box[grown], was[grown])
}


done('grid actions')
