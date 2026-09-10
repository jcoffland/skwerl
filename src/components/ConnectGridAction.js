import GridAction from './GridAction.js'
import {knobPort} from '../engine/portConfig.js'
import Connection from '../engine/Connection.js'


export default class ConnectGridAction extends GridAction {
  type = 'connect'
  id   = 'live-connection'


  // `fanOut` is Shift held on the way in: take every wire off this output
  // rather than starting a new one (see onStart)
  constructor(grid, fanOut) {
    super(grid)
    this.fanOut = fanOut
  }


  onStart(e) {
    const grid = this.grid
    const {id, port, out} = grid.snapPort

    // SHIFT on an output takes every wire leaving it and moves their SOURCE
    // end, which is the one you normally cannot move (Joseph, 2026-09-02).
    // Each keeps its own destination; dropping on another output re-sources
    // the lot, dropping on nothing removes them.
    if (out && this.fanOut) {
      const wires = grid.graph.connections
        .filter(c => c.srcID == id && c.srcPort == port)
        .map(c => ({...c}))

      if (!wires.length) return grid.cancelAction()   // nothing to move
      return Object.assign(this, {wires, out: true})
    }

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

    // Cut the grabbed wire (or wires) live, the moment the drag begins -- not
    // on release -- as a transient edit, so dropping them back where they were
    // leaves the undo and redo stacks completely untouched
    if (!this.cut && (this.wire || this.wires)) {
      this.cut = true
      grid.command('begin-transient')
      for (const w of this.wires ?? [this.wire]) grid.command('del-con', w)
      grid.command('end-transient')
    }

    let pos = grid.mapScreenCoords(grid.nearest(e))

    // The free end snaps to whichever KIND of port it is looking for: an
    // input for a wire being routed forwards, an output for a fan-out whose
    // source is what moves
    if (snapPort && !!snapPort.out == !!this.wires) pos = snapPort.pos

    this.end = pos
    if (!this.wires) this.start = this.pos
  }


  // Every live wire this drag is drawing, as the grid renders one per entry.
  // A fan-out anchors each at its own DESTINATION and takes the free end to
  // the pointer; anything else is the single wire.
  get live() {
    if (!this.wires) return this.start && this.end ? [this] : []

    return this.wires.map(w => ({
      start: this.end,
      end:   this.grid.portMap.getPortPosition(w.dstID, w.dstPort, false),
    })).filter(w => w.start && w.end)
  }


  // Put a live-cut wire back, leaving no trace in the history.  A wire that was
  // never cut -- a new one dragged off an output -- needs nothing.
  restore() {
    const grid = this.grid
    grid.command('begin-transient')
    for (const w of this.wires ?? [this.wire]) grid.command('add-con', w)
    grid.command('end-transient')
  }


  onCancel() {if (this.cut) this.restore()}


  onEnd(e) {
    const grid = this.grid
    const snap = grid.snapPort

    if (this.wires) return this.endFanOut(snap)

    // A wire drawn forwards ends on an INPUT -- the same rule the drag drew by
    // (see onMove), applied again to what it was dropped on.  An output is not
    // a destination, and the easiest one to land on is the very dot the wire
    // came from: that went out as an output-to-output connection, which the
    // graph refuses in the console with nothing said on screen.
    const to = snap?.out ? null : snap

    if (this.cut) return this.endReroute(to)

    // New wire from a grabbed output; ignore an un-dragged input grab
    if (this.wire || !to) return
    grid.command('begin-block', 'connect')
    this.connectTo(to)
    grid.command('end-block')
  }


  // Finish a fan-out move: every wire re-sourced from the output it was
  // dropped on, or all of them gone.  One block, so it is one undo step.
  endFanOut(snap) {
    const grid = this.grid
    const to   = snap?.out ? snap : null
    const w0   = this.wires[0]

    if (!this.cut) return                    // never dragged: nothing happened

    // Dropped back where they came from: restore transiently, no trace
    if (to && to.id == w0.srcID && to.port == w0.srcPort) return this.restore()

    grid.command('begin-block',
      to ? 'move connections' : 'disconnect')

    for (const w of this.wires) grid.command('del-con', w)

    if (to) {
      for (const w of this.wires)
        grid.command('add-con',
          Connection.create(to.id, to.port, w.dstID, w.dstPort))

      grid.message(`Moved ${this.wires.length} connection` +
        (this.wires.length == 1 ? '' : 's'))

    } else grid.message(`Removed ${this.wires.length} connection` +
      (this.wires.length == 1 ? '' : 's'))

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
    // Unwiring a strip takes it away with it, unless something else still
    // holds it -- a compound's face, or data it was drawn with (see
    // Grid.settle).  That settle rides in this block, so one undo puts the wire
    // and the strip back together.
    grid.command('begin-block', snap ? 'move connection' : 'disconnect')
    grid.command('del-con', w)

    if (snap) this.connectTo(snap)
    else grid.message('Connection removed')

    grid.command('end-block')
  }


  // Wire this source endpoint (this.id/this.port) to a target input port.
  //
  // Wiring a growing component's spare port is what reveals the next strip, and
  // that happens on the way out: the wire IS the reference that holds the strip,
  // so the grid settles the count from it (see Grid.command).
  connectTo(dst) {
    const grid = this.grid
    const mode = this.armMode(dst)

    if (mode) grid.command('begin-block', 'connect')

    this.replace(dst.id, dst.port)
    const con = Connection.create(this.id, this.port, dst.id, dst.port)
    grid.command('add-con', con)

    if (mode) {
      grid.command('set-value',
        {id: dst.id, port: dst.port, key: 'modMode', end: 'offset'})
      grid.command('end-block')
    }

    grid.message('Connection created')

    return con
  }


  // A wire onto a KNOB is a modulation, and a new one is OFFSET at no depth:
  // it does nothing until a depth is set on the ring, which is predictable and
  // leaves the knob meaning what it says.
  //
  // Written on the port by the GESTURE rather than defaulted in the engine.
  // With no mode at all a port reads `raw`, where the wire passes THROUGH in
  // its own units -- which is what every pass-through wire relies on, from MIDI
  // pitch into an oscillator to a gate into an envelope, and is meaningless on
  // a knob (an LFO at +/-1 into a cutoff sits at 20 Hz).  Made the fallback
  // instead, offset silenced sixteen of the test files and four golden graphs
  // (see portConfig.modModeOf).  So stored patches keep what they meant and
  // only a new connection gets the new default.
  //
  // Nothing that already says something is touched -- a mode, or a depth, which
  // means offset already -- and nothing that has no knob to move: a port with
  // no value is a wire through, and offsetting it would leave it at zero.
  armMode(dst) {
    const cfg = this.grid.graph.components[dst.id]?.inputs?.[dst.port]

    return knobPort(cfg) && cfg.modMode == undefined && cfg.mod == undefined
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
