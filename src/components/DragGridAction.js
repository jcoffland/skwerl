import {toRaw}    from 'vue'
import GridAction from './GridAction.js'
import {reID}     from '../engine/Clipboard.js'


export default class DragGridAction extends GridAction {
  type        = 'drag'
  components  = {}
  connections = []


  constructor(grid, isNew) {
    super(grid)
    this.isNew = isNew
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
    const ids  = grid.selection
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

    } else this.onCopy(e)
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