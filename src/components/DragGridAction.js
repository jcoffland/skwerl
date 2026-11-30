// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {toRaw}    from 'vue'
import GridAction from './GridAction.js'
import {reID}     from '../engine/Clipboard.js'
import {layoutOf, moveTo} from '../engine/layout.js'
import {guardProxy} from '../engine/guardProxy.js'


export default class DragGridAction extends GridAction {
  type        = 'drag'
  components  = {}
  connections = []

  // Where the drag has pushed what is already on the grid, and whether it
  // cannot be placed at all.  A preview: it lives on the action, so nothing in
  // the graph moves until the drop is taken (see Grid.components, makeRoom).
  pushed  = {}
  blocked = false

  // Whether the drag has travelled: a copy sits on its original until it has,
  // and is not a drag to look at yet (see Grid.dragIds).  One off the palette
  // is being carried from the first move.
  moved   = false


  // `tmpls` for a new drag carrying its own, where a palette drag's is the
  // grid's pending component (see Grid.carryMedia)
  constructor(grid, isNew, id, tmpls) {
    super(grid)
    this.isNew = isNew
    this.id    = id        // the component grabbed, for a copy drag
    this.tmpls = tmpls
  }


  // Several stack down from the pointer a cell apart, as a library drop lays
  // them (see App.onMediaDrop)
  onNew(tmpl) {
    if (!tmpl) return this.grid.cancelAction()

    const comps = {}
    let y

    for (const t of [].concat(tmpl)) {
      const comp = this.createComponent(t)
      const {width, height} = layoutOf(comp)
      comp._xOff = Math.round(-width / 2)
      comp._yOff = y ?? Math.round(-height / 2)
      y = comp._yOff + height + 1

      comps[this.newCompID(comp.type, comps)] = comp
    }

    this.components = comps
  }


  // ...clear of the ones already taken for this drag
  newCompID(type, taken) {
    return this.grid.newCompID(type, id => !!this.grid.components[id] || !!taken[id])
  }


  // Guarded because this is where a proxy in the graph SURFACES: the clone
  // refuses it, naming only `#<Object>` or `[object Array]`, and the failure is
  // a component that cannot be copied with nothing to say why.  The guard runs
  // first, in dev, and names the path (see engine/guardProxy.js).
  createComponent(tmpl) {
    const raw = toRaw(tmpl)
    guardProxy(raw, raw.type ?? '')
    return structuredClone(raw)
  }


  // A drag copy is structured-cloned rather than serialized, so it keeps what
  // the engine has already resolved (a Sampler's buffers); a clipboard copy
  // cannot, and re-resolves instead (see Clipboard.js).
  //
  // Taken on the first move that leaves the grabbed cell, not on the press:
  // until then there is no copy to draw and nothing parts for one (a Ctrl
  // press used to shove its neighbours aside for a clone stacked exactly on
  // the original).  The offsets are from where it was GRABBED, so the copy
  // follows the pointer that far behind it.
  onCopy() {
    const grid = this.grid
    // What you grabbed is what you copy: the selection when the component is
    // in it, else that one component -- WITHOUT selecting it first, so a
    // Ctrl-click that copies nothing cannot clear the selection either
    const ids  = this.id != undefined && !grid.selection.has(this.id)
      ? new Set([this.id]) : grid.selection
    const {x, y} = this.from
    const clip = {components: {}, connections: []}

    for (const id of ids)
      clip.components[id] = this.createComponent(grid.components[id])

    clip.connections = grid.graph.connections
      .filter(con => ids.has(con.srcID) && ids.has(con.dstID))
      .map(con => structuredClone(toRaw(con)))

    const {components, connections} = reID(clip, grid.allocID())

    for (const comp of Object.values(components)) {
      comp._xOff = layoutOf(comp).x - x
      comp._yOff = layoutOf(comp).y - y
    }

    this.components  = components
    this.connections = connections
  }


  onStart(e) {
    const grid = this.grid

    if (this.isNew) {
      this.onNew(this.tmpls ?? grid.pendingComp)
      grid.pendingComp = null

    } else this.from = grid.cellAt(e)   // where it was grabbed (see onCopy)
  }


  onMove(e) {
    const {x, y} = this.grid.cellAt(e)

    this.moved = !this.from || x != this.from.x || y != this.from.y

    // Nothing is copied, and so nothing parts, until the drag has left the
    // cell it was grabbed on.  Once taken the copy tracks the pointer, back
    // over the original included -- where the release is a toggle (see onEnd).
    if (this.from && !Object.keys(this.components).length) {
      if (!this.moved) return
      this.onCopy()
    }

    for (let comp of Object.values(this.components)) {
      moveTo(comp, x + comp._xOff, y + comp._yOff)
    }

    this.repush()
  }


  // What has to move out of the way, from where the drag has got to.  Worked
  // out again on every move and from the layout as it was before the drag, so
  // the pushes never accumulate: move away and everything comes back.
  //
  // These components are not in the graph yet, so what is pushed is everything
  // that IS -- the ids being carried never collide with it.
  repush() {
    const comps = Object.values(this.components)
    if (!comps.length) return

    const boxes = comps.map(c =>
      ({...layoutOf(c), w: layoutOf(c).width, h: layoutOf(c).height}))

    // The middle of everything being carried.  Which one is under the pointer
    // is not knowable here -- a copy drag re-IDs what it took, so the grabbed
    // id names the original -- and for the common case, one component off the
    // palette or the library, the two are the same point anyway.
    const l = Math.min(...boxes.map(b => b.x))
    const t = Math.min(...boxes.map(b => b.y))
    const r = Math.max(...boxes.map(b => b.x + b.w))
    const b = Math.max(...boxes.map(b => b.y + b.h))

    const to = this.grid.pushFor(new Set(Object.keys(this.components)), boxes,
      {x: (l + r) / 2, y: (t + b) / 2})

    this.pushed  = to ?? {}
    this.blocked = to == null
  }


  onEnd(e) {
    const grid = this.grid

    // A Ctrl press that never travelled is a selection TOGGLE, not a copy:
    // Ctrl-click toggles and Ctrl-drag copies, which never collide because a
    // copy needs travel (see docs/Mouse_Input.md).  Copying in place used to
    // land the clone on the original's own cell and fail with "Cannot place
    // component", having already cleared the selection to do it.
    if (this.from && this.id != undefined) {
      const at = grid.cellAt(e)
      if (at.x == this.from.x && at.y == this.from.y)
        return grid.toggleSelect(this.id)
    }

    // Place at the release point: `dragover` fires ~once a frame, so a fast
    // drag leaves the last one cells behind, on a cell that may be occupied
    this.onMove(e)

    const comps = this.components
    if (!Object.keys(comps).length) return

    const fits = !this.blocked && Object.entries(comps).every(([id, comp]) =>
      grid.canPlaceComponent(layoutOf(comp), id))

    if (!fits) return grid.message('Cannot place component')

    grid.command('begin-block', 'copy components')

    // Whatever parted for it, first -- so the space is clear when it lands
    if (Object.keys(this.pushed).length) {
      const moves = {}

      for (const [id, to] of Object.entries(this.pushed)) {
        const was = layoutOf(grid.graph.components[id])
        moves[id] = {startX: was.x, startY: was.y, endX: to.x, endY: to.y}
      }

      this.pushed = {}
      grid.command('mov-comps', moves)
    }

    // Components
    for (const [id, comp] of Object.entries(comps)) {
      delete comp._xOff
      delete comp._yOff
      grid.command('add-comp', {id, config: comp})
    }

    // Connections
    for (let con of (this.connections ?? []))
      grid.command('add-con', con)

    grid.command('end-block')
    grid.message('Added components')
  }
}