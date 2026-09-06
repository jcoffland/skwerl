import GridAction from './GridAction.js'


// Dragging what is already on the grid.  The components being moved are written
// live, so what you see under the pointer is what will be committed; everything
// they land on is pushed out of the way as a PREVIEW, on the action rather than
// in the graph, so nothing but the drop itself is ever recorded.
export default class MoveGridAction extends GridAction {
  type = 'move'

  // Where the drag has pushed the rest, and whether it cannot be placed at all.
  // Declared here so the reactive proxy has them from the start (see
  // Grid.startAction, Grid.components).
  pushed  = {}
  blocked = false

  // What is being carried, by id -- read for the drag outline before onStart
  // has filled it in (see Grid.dragIds)
  comps = {}


  // `id` is the component the press landed on -- the one the pointer is aiming,
  // which is what the push parts around.  A selection may hold many.
  constructor(grid, id) {
    super(grid)
    this.id = id
  }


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

    this.repush()
  }


  // What has to move out of the way, from where the drag has got to.  Worked
  // out again on every move and from the layout as it was before the drag, so
  // the pushes never accumulate: move back and everything comes back with you.
  repush() {
    const grid  = this.grid
    const ids   = new Set(Object.keys(this.comps))
    const boxes = [...ids].map(id => {
      const c = grid.components[id]
      return {x: c.x, y: c.y, w: c.width, h: c.height}
    })

    // The component under the pointer, or the first of them where the press
    // landed on something no longer in the selection
    const at = grid.components[ids.has(this.id) ? this.id : [...ids][0]]
    const to = grid.pushFor(ids, boxes,
      {x: at.x + at.width / 2, y: at.y + at.height / 2})

    this.pushed  = to ?? {}
    this.blocked = to == null
  }


  // Put everything back where the drag found it.  Only the dragged components
  // were written; the push was never more than a preview.
  restore() {
    for (const [id, pos] of Object.entries(this.comps)) {
      const comp = this.grid.components[id]
      comp.x = pos.startX
      comp.y = pos.startY
    }

    this.pushed  = {}
    this.blocked = false
  }


  onCancel() {this.restore()}


  onEnd(e) {
    const grid = this.grid
    let moved  = false

    for (const [id, pos] of Object.entries(this.comps)) {
      const comp = grid.components[id]
      pos.endX = comp.x
      pos.endY = comp.y
      if (pos.startX != pos.endX || pos.startY != pos.endY) moved = true
    }

    // Nothing could part for it, or it landed on something all the same: the
    // drop is refused, as it has always been (see Grid.canPlaceComponent)
    const fits = !this.blocked && Object.keys(this.comps).every(id =>
      grid.canPlaceComponent(grid.components[id], id))

    if (!fits) return this.restore()
    if (!moved && !Object.keys(this.pushed).length) return

    // The drag and what it pushed are one move, so they are one undo step
    const moves = {...this.comps}

    for (const [id, to] of Object.entries(this.pushed)) {
      const was = grid.graph.components[id]
      moves[id] = {startX: was.x, startY: was.y, endX: to.x, endY: to.y}
    }

    this.pushed = {}
    grid.command('mov-comps', moves)
  }
}
