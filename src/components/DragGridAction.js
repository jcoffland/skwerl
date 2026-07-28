import {toRaw}    from 'vue'
import GridAction from './GridAction.js'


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


  compIDExists(id) {return !!this.grid.components[id]}


  newCompID(type, idExists) {return this.grid.newCompID(type, idExists)}


  createComponent(tmpl) {return structuredClone(toRaw(tmpl))}


  onCopy(e) {
    const grid = this.grid
    const ids  = grid.selection
    let {x, y} = grid.getRelativeCoords(e)
    x = Math.round(x / grid.gridSize)
    y = Math.round(y / grid.gridSize)

    // Components
    const components = {}
    const idMap      = new Map
    const newIDs     = new Set
    const idExists   = id => this.compIDExists(id) || newIDs.has(id)
    for (const id of ids) {
      const comp  = this.createComponent(grid.components[id])
      const newID = this.newCompID(comp.type, idExists)
      comp._xOff  = comp.x - x
      comp._yOff  = comp.y - y
      components[newID] = comp
      idMap.set(id, newID)
      newIDs.add(newID)
    }

    // Connections
    const connections = []
    grid.graph.connections.map(con => {
      if (ids.has(con.srcID) && ids.has(con.dstID)) {
        const newCon = structuredClone(toRaw(con))
        newCon.srcID = idMap.get(con.srcID)
        newCon.dstID = idMap.get(con.dstID)
        connections.push(newCon)
      }
    })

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
    const grid = this.grid
    let {x, y} = grid.getRelativeCoords(e)

    x = Math.round(x / grid.gridSize)
    y = Math.round(y / grid.gridSize)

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