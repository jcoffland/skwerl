import GridAction from './GridAction.js'
import Connection from '../engine/Connection.js'


export default class ConnectGridAction extends GridAction {
  type = 'connect'
  id   = 'live-connection'


  onStart(e) {
    const grid = this.grid
    const {id, port, out} = grid.snapPort

    if (!out) {
      // Grab the wire feeding this input to reroute/detach it; anchor the drag
      // at its source so the free (destination) end follows the pointer
      const wire = grid.findWire(id, port)
      if (!wire) return grid.cancelAction()
      const pos = grid.portMap.getPortPosition(wire.srcID, wire.srcPort, true)
      Object.assign(this,
        {id: wire.srcID, port: wire.srcPort, out: true, pos, wire})

    } else Object.assign(this, grid.snapPort)   // grab an output: new wire
  }


  onMove(e) {
    const grid     = this.grid
    const snapPort = grid.snapPort

    // Cut the grabbed wire live, the moment the drag begins (not on release),
    // as a transient edit -- so dropping it back where it was leaves the undo
    // and redo stacks completely untouched
    if (this.wire && !this.cut) {
      this.cut = true
      grid.command('begin-transient')
      for (const c of this.wire.cons) grid.command('del-con', c)
      grid.command('end-transient')
    }

    let pos = grid.mapScreenCoords(grid.nearest(e))
    if (snapPort && !snapPort.out) pos = snapPort.pos   // snap to an input dot

    this.start = this.pos
    this.end   = pos
  }


  onEnd(e) {
    const grid = this.grid
    const snap = grid.snapPort

    if (this.cut) return this.endReroute(snap)

    // New wire from a grabbed output; ignore an un-dragged input grab
    if (this.wire || !snap) return
    grid.command('begin-block', 'connect')
    this.connectTo(snap)
    grid.command('end-block')
  }


  // Finish a live-cut reroute: put the wire back (no history), or record the
  // detach/move as a single atomic step
  endReroute(snap) {
    const grid = this.grid
    const w    = this.wire

    // Dropped back where it was: restore transiently, leaving no trace
    if (snap && snap.id == w.dstID && snap.port == w.dstPort) {
      grid.command('begin-transient')
      for (const c of w.cons) grid.command('add-con', c)
      grid.command('end-transient')
      return
    }

    // The del-cons re-record the (already-applied) cut so undo restores the
    // original wire; a move then adds the new connections in the same block
    grid.command('begin-block', snap ? 'move connection' : 'disconnect')
    for (const c of w.cons) grid.command('del-con', c)
    if (snap) this.connectTo(snap)
    else grid.message('Connection removed')
    grid.command('end-block')
  }


  // Wire this source endpoint (this.id/this.port) to a target input endpoint,
  // expanding group endpoints by matching member names
  connectTo(dst) {
    const grid  = this.grid
    const names = this.memberPairs(this.id, this.port, dst.id, dst.port)
    if (names && !names.length) return grid.message('No matching ports')

    const pairs = names ? names.map(n => [n, n]) : [[this.port, dst.port]]
    for (const [src, d] of pairs) {
      this.replace(dst.id, d)
      grid.command('add-con', Connection.create(this.id, src, dst.id, d))
    }
    grid.message('Connection created')
  }


  // Drop an existing connection into (id, port) so a new one replaces it
  replace(id, port) {
    const con = this.getInputConnection(id, port)
    if (con) this.grid.command('del-con', con)
  }


  // Member names to wire when either endpoint is a group (name intersection),
  // or null when neither endpoint is a group
  memberPairs(srcID, srcPort, dstID, dstPort) {
    const grid = this.grid
    const sg = grid.groupMembers(srcID, srcPort, true)
    const dg = grid.groupMembers(dstID, dstPort, false)
    if (!sg && !dg) return null
    const dNames = new Set(dg || [dstPort])
    return (sg || [srcPort]).filter(n => dNames.has(n))
  }


  getInputConnection(id, port) {
    for (const con of this.grid.graph.connections)
      if (id == con.dstID && port == con.dstPort)
        return con
  }
}
