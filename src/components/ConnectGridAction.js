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
      const con = grid.findConnection(id, port)
      if (!con) return grid.cancelAction()
      const pos = grid.portMap.getPortPosition(con.srcID, con.srcPort, true)
      Object.assign(this,
        {id: con.srcID, port: con.srcPort, out: true, pos, wire: con})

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
      grid.command('del-con', this.wire)
      grid.command('end-transient')
    }

    let pos = grid.mapScreenCoords(grid.nearest(e))
    if (snapPort && !snapPort.out) pos = snapPort.pos   // snap to an input dot

    this.start = this.pos
    this.end   = pos
  }


  // Put a live-cut wire back, leaving no trace in the history.  A wire that was
  // never cut -- a new one dragged off an output -- needs nothing.
  restore() {
    const grid = this.grid
    grid.command('begin-transient')
    grid.command('add-con', this.wire)
    grid.command('end-transient')
  }


  onCancel() {if (this.cut) this.restore()}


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
    if (snap && snap.id == w.dstID && snap.port == w.dstPort)
      return this.restore()

    // The del-con re-records the (already-applied) cut so undo restores the
    // original wire; a move then adds the new connection in the same block.
    //
    // The wire just made is what the shrink has to be told about: commands go
    // out to the worker and only come back as graph state, so the connection
    // list the grid is holding here is still the one from before this gesture
    // (see App.onEngineCommand).  A shrink blind to the new wire collapses the
    // very strip the move revealed.
    grid.command('begin-block', snap ? 'move connection' : 'disconnect')
    grid.command('del-con', w)

    const made = snap ? this.connectTo(snap) : null
    if (!snap) grid.message('Connection removed')

    grid.shrink(w.dstID, w, made)
    grid.shrink(w.srcID, w, made)
    grid.command('end-block')
  }


  // Wire this source endpoint (this.id/this.port) to a target input port.
  // Reaching a growing component's spare port reveals the next strip, which
  // needs room -- and if there is none, the connection does not happen either.
  // Either end may be the growing one: an Automation lane is revealed by
  // patching its output, a console strip by feeding its input.
  //
  // Answers the wire it made, or null where there was no room for it: a caller
  // in the middle of a block needs to know what the grid does not yet.
  connectTo(dst) {
    const grid = this.grid
    if (!grid.grow(dst.id, dst.port)) return null
    if (!grid.grow(this.id, this.port)) return null

    this.replace(dst.id, dst.port)
    const con = Connection.create(this.id, this.port, dst.id, dst.port)
    grid.command('add-con', con)
    grid.message('Connection created')

    return con
  }


  // Drop an existing connection into (id, port) so a new one replaces it
  replace(id, port) {
    const con = this.getInputConnection(id, port)
    if (con) this.grid.command('del-con', con)
  }


  getInputConnection(id, port) {
    for (const con of this.grid.graph.connections)
      if (id == con.dstID && port == con.dstPort)
        return con
  }
}
