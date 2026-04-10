import GridAction from './GridAction.js'


export default class ResizeGridAction extends GridAction {
  type = 'resize'


  constructor(grid, id) {
    super(grid)
    this.id = id
  }


  onStart(e) {
    const grid = this.grid
    const comp = grid.components[this.id]
    this.start = {x: e.clientX, y: e.clientY, w: comp.width, h: comp.height}
  }


  onMove(e) {
    const grid         = this.grid
    const {x, y, w, h} = this.start
    const newW = Math.round((e.clientX - x) / grid.scaledGridSize + w)
    const newH = Math.round((e.clientY - y) / grid.scaledGridSize + h)

    const comp   = grid.components[this.id]
    const resize = comp.resize
    const bounds = {
      x:      comp.x,
      y:      comp.y,
      width:  Math.max(resize.minX, Math.min(resize.maxX, newW)),
      height: Math.max(resize.minY, Math.min(resize.maxY, newH)),
    }

    if (grid.canPlaceComponent(bounds, this.id)) {
      comp.width  = bounds.width
      comp.height = bounds.height
    }
  }


  onEnd(e) {
    const grid = this.grid
    const id   = this.id
    const comp = grid.components[id]
    const dw   = comp.width  - this.start.w
    const dh   = comp.height - this.start.h

    if (dh || dw) {
      const data = {
        id,
        width:     comp.width,
        height:    comp.height,
        oldWidth:  this.start.w,
        oldHeight: this.start.h,
      }
      grid.command('rsz-comp', data)
    }
  }
}