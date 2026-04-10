import GridAction from './GridAction.js'


export default class SelectGridAction extends GridAction {
  type = 'select'


  get style() {
    const {x, y, width, height} = this.box
    if (!width || !height) return {}

    return {
      left:   `${x}px`,
      top:    `${y}px`,
      width:  `${width}px`,
      height: `${height}px`
    }
  }


  onStart(e) {
    const grid     = this.grid
    this.start     = grid.getRelativeCoords(e)
    this.box       = {x: this.start.x, y: this.start.y, width: 0, height: 0}
    this.selection = new Set([...grid.selection])
  }


  onMove(e) {
    const grid  = this.grid
    const pos   = grid.getRelativeCoords(e)
    const start = this.start
    const minX  = Math.min(start.x, pos.x)
    const minY  = Math.min(start.y, pos.y)
    const maxX  = Math.max(start.x, pos.x)
    const maxY  = Math.max(start.y, pos.y)

    this.box = {
      x:      minX,
      y:      minY,
      width:  maxX - minX,
      height: maxY - minY
    }

    // Update selection from box bounds
    const selection = new Set([...this.selection])

    for (const [id, comp] of Object.entries(grid.components)) {
      const cl = comp.x * grid.gridSize
      const ct = comp.y * grid.gridSize
      const cr = cl + comp.width  * grid.gridSize
      const cb = ct + comp.height * grid.gridSize

      if (!(maxX < cl || cr < minX || maxY < ct || cb < minY))
        selection.add(id)
    }

    grid.selection = selection
  }
}