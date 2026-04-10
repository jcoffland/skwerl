import GridAction from './GridAction.js'
import Connection from '../engine/Connection.js'


export default class ConnectGridAction extends GridAction {
  type = 'connect'


  onStart(e) {
    const grid = this.grid
    const {id, port, out} = grid.snapPort

    if (!out) {
      // Get existing connection
      const con = this.getInputConnection(id, port)
      if (con) {
        const {srcID, srcPort} = con
        const pos = grid.getPortPosition(srcID, srcPort, true)
        Object.assign(this,
          {id: srcID, port: srcPort, out: !out, pos, oldCon: con})

      } else grid.cancelAction()

    } else Object.assign(this, grid.snapPort)
  }


  onMove(e) {
    const grid     = this.grid
    const snapPort = grid.snapPort
    const {out, oldCon, oldDeleted} = this

    // If we've moved far enough away, delete the old connection
    if (oldCon && !oldDeleted &&
      (snapPort?.dstPort != oldCon.dstPort ||
       snapPort?.dstID   != oldCon.dstID)) {
      this.oldDeleted = true
      grid.command('del-con', oldCon)
    }

    let pos = grid.mapScreenCoords(grid.nearest(e))
    if (snapPort && snapPort.out != out) pos = snapPort.pos

    const a     = this.pos
    const b     = pos
    const start = out ? a : b
    const end   = out ? b : a

    this.path = grid.createPath(start, end)
  }


  onEnd(e) {
    const grid = this.grid
    if (!grid.snapPort) return
    const {id: dstID, port: dstPort, out} = grid.snapPort
    const {id: srcID, port: srcPort}      = this

    const con = Connection.create(srcID, srcPort, dstID, dstPort)
    if (out) Connection.flip(con)

    if (this.oldDeleted) grid.$emit('action', 'undo')

    const oldCon = this.oldCon

    if (!oldCon || !Connection.equals(con, oldCon)) {
      // Replace connection
      const rplCon = this.getInputConnection(dstID, dstPort)
      const block  = rplCon || oldCon

      if (block)  grid.command('begin-block', 'connection')
      if (oldCon) grid.command('del-con', oldCon)
      if (rplCon) grid.command('del-con', rplCon)

      grid.command('add-con', con)
      if (block) grid.command('end-block')
      grid.message('Connection created')
    }
  }


  getInputConnection(id, port) {
    for (let con of this.grid.graph.connections)
      if (id == con.dstID && port == con.dstPort)
        return con
  }
}