import {toRaw}    from 'vue'
import GridAction from './GridAction.js'
import {reID}     from '../engine/Clipboard.js'


export default class DragGridAction extends GridAction {
  type        = 'drag'
  components  = {}
  connections = []


  constructor(grid, isNew, id) {
    super(grid)
    this.isNew = isNew
    this.id    = id        // the component grabbed, for a copy drag
  }


  onNew(tmpl) {
    if (!tmpl) return this.grid.cancelAction()

    const comp = this.createComponent(tmpl)
    const id   = this.newCompID(comp.type)
    comp._xOff = Math.round(-comp.width  / 2)
    comp._yOff = Math.round(-comp.height / 2)

    this.components = {[id]: comp}
  }


  newCompID(type) {return this.grid.newCompID(type)}


  createComponent(tmpl) {return structuredClone(toRaw(tmpl))}


  // A drag copy is structured-cloned rather than serialized, so it keeps what
  // the engine has already resolved (a Sampler's buffers); a clipboard copy
  // cannot, and re-resolves instead (see Clipboard.js).
  onCopy(e) {
    const grid = this.grid
    // What you grabbed is what you copy: the selection when the component is
    // in it, else that one component -- WITHOUT selecting it first, so a
    // Ctrl-click that copies nothing cannot clear the selection either
    const ids  = this.id != undefined && !grid.selection.has(this.id)
      ? new Set([this.id]) : grid.selection
    const {x, y} = grid.cellAt(e)
    const clip = {components: {}, connections: []}

    for (const id of ids)
      clip.components[id] = this.createComponent(grid.components[id])

    clip.connections = grid.graph.connections
      .filter(con => ids.has(con.srcID) && ids.has(con.dstID))
      .map(con => structuredClone(toRaw(con)))

    const {components, connections} = reID(clip, grid.allocID())

    for (const comp of Object.values(components)) {
      comp._xOff = comp.x - x
      comp._yOff = comp.y - y
    }

    this.components  = components
    this.connections = connections
  }


  onStart(e) {
    const grid = this.grid

    if (this.isNew) {
      this.onNew(grid.pendingComp)
      grid.pendingComp = null

    } else {
      this.onCopy(e)
      this.from = grid.cellAt(e)     // where it was grabbed (see onEnd)
    }
  }


  onMove(e) {
    const {x, y} = this.grid.cellAt(e)

    for (let comp of Object.values(this.components)) {
      comp.x = x + comp._xOff
      comp.y = y + comp._yOff
    }
  }


  onEnd(e) {
    const grid  = this.grid
    const comps = this.components
    if (!Object.keys(comps).length) return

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

    for (let [id, comp] of Object.entries(comps))
      if (!grid.canPlaceComponent(comp, id))
        return grid.message('Cannot place component')

    grid.command('begin-block', 'copy components')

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