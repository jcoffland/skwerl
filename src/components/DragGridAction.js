import {toRaw}    from 'vue'
import GridAction from './GridAction.js'


export default class DragGridAction extends GridAction {
  type = 'drag'


  constructor(grid, isNew) {
    super(grid)
    this.isNew = isNew
  }


  onNew(tmpl) {
    if (!tmpl) return this.grid.cancelAction()
    const comp = this.createComponent(tmpl)
    comp._xOff = Math.round(-comp.width  / 2)
    comp._yOff = Math.round(-comp.height / 2)
    this.components = {[comp.id]: comp}
  }


  compIDExists(id) {return !!this.grid.components[id]}


  newCompID(type, idExists) {
    for (let i = 0; i < 10000; i++) {
      const id = `${type}-${i}`
      if (!idExists(id)) return id
    }

    throw TypeError('Could not allocate component ID')
  }


  createComponent(tmpl, idExists = id => this.compIDExists(id)) {
    let comp = structuredClone(toRaw(tmpl))
    comp.id = this.newCompID(tmpl.type, idExists)
    return comp
  }


  onCopy(e) {
    const grid = this.grid
    const ids  = grid.selection
    let {x, y} = grid.getRelativeCoords(e)
    x = Math.round(x / grid.gridSize)
    y = Math.round(y / grid.gridSize)
    this.components  = {}
    this.connections = []

    // Components
    const idMap    = new Map
    const newIDs   = new Set
    const idExists = id => this.compIDExists(id) || newIDs.has(id)
    for (const id of ids) {
      const comp = this.createComponent(grid.components[id], idExists)
      comp._xOff = comp.x - x
      comp._yOff = comp.y - y
      this.components[comp.id] = comp
      idMap.set(id, comp.id)
      newIDs.add(comp.id)
    }

    grid.graph.connections.map(con => {
      if (ids.has(con.srcID) && ids.has(con.dstID)) {
        const newCon = structuredClone(toRaw(con))
        newCon.srcID = idMap.get(con.srcID)
        newCon.dstID = idMap.get(con.dstID)
        this.connections.push(newCon)
      }
    })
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
    const comps = Object.values(this.components)
    if (!comps.length) return

    for (let comp of comps)
      if (!grid.canPlaceComponent(comp))
        return grid.message('Cannot place component')

    grid.command('begin-block', 'copy components')

    // Components
    for (const comp of comps) {
      delete comp._xOff
      delete comp._yOff
      grid.command('add-comp', {id: comp.id, config: comp})
    }

    // Connections
    for (let con of (this.connections ?? []))
      grid.command('add-con', con)

    grid.command('end-block')
    grid.message('Added components')
  }
}