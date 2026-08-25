import GridAction from './GridAction.js'


export default class MoveGridAction extends GridAction {
  type = 'move'


  onStart(e) {
    const grid = this.grid
    this.start = {x: e.clientX, y: e.clientY}
    this.comps = Object.fromEntries(Array.from(grid.selection, id => {
      const {x: startX, y: startY} = grid.components[id]
      return [id, {startX, startY}]
    }))
  }


  onMove(e) {
    const grid           = this.grid
    const {x: mX, y: mY} = grid.nearest(e)
    const {x: sX, y: sY} = this.start
    const dX = (mX - sX) / grid.scaledGridSize
    const dY = (mY - sY) / grid.scaledGridSize

    for (const [id, pos] of Object.entries(this.comps)) {
      const comp = grid.components[id]
      comp.x = Math.round(pos.startX + dX)
      comp.y = Math.round(pos.startY + dY)
    }
  }


  // Put everything back where the drag found it
  restore() {
    for (const [id, pos] of Object.entries(this.comps)) {
      const comp = this.grid.components[id]
      comp.x = pos.startX
      comp.y = pos.startY
    }
  }


  onCancel() {this.restore()}


  onEnd(e) {
    const grid = this.grid
    let moved  = false
    let failed = false

    for (const [id, pos] of Object.entries(this.comps)) {
      const comp = grid.components[id]
      pos.endX = comp.x
      pos.endY = comp.y
      if (pos.startX != pos.endX || pos.startY != pos.endY) moved = true

      if (!grid.canPlaceComponent(comp, id)) {
        failed = true
        break
      }
    }

    if (failed) this.restore()
    else if (moved) grid.command('mov-comps', this.comps)
    // Nothing moved, so the press was a click on whatever was under it
    else grid.componentClicked()
  }
}