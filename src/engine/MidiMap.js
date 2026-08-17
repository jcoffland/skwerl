import MsgType                from './MsgType.js'
import {toPercent, fromPercent} from './portScale.js'
import {derivedFace}          from './Compound.js'


// How long a mapped control must be still before its move becomes one undo step
const COMMIT_MS = 1000

// Commands that can add, remove or re-point a mapping
const RESCAN = new Set(
  ['add-comp', 'del-comp', 'set-value', 'edit', 'reset', 'end-load'])


// Owner of the live MIDI control mappings.  A mapping belongs to the component,
// not to a knob: `config.inputs[<port>].midi` is the source of truth, and this
// drives the input whether or not a control for it is on screen -- an input
// inside a compound, or the whole project while a subgraph is open.  Controls
// only display the value that comes back.
//
// Web MIDI is main-thread only, so this sits beside the engine and drives the
// worker by message index, which is per-port and independent of nesting.  The
// undoable commit needs the component's path id, so the walk tracks it.
export default class MidiMap {
  // `history` is the graph to follow (never a library-edit scratch graph: a
  // mapping belongs to a setup, not to a published component).  `command`
  // issues an undoable graph command.
  constructor(engine, history, command) {
    this.engine   = engine
    this.history  = history
    this.command  = command
    this.mapped   = new Map()     // `<path>.<port>` -> entry
    this.loading  = false
    this.listener = cmd => this.onCommand(cmd)

    history.addListener(this.listener)
    this.sync()
  }


  // Also trigger on an open compound's sub-editor graph: edits made in there
  // echo to it rather than to the project graph, though what they change are
  // the same nested configs `sync` walks.  Pass null when none is open.
  follow(history) {
    this.extra?.removeListener(this.listener)
    this.extra = history
    history?.addListener(this.listener)
    this.sync()
  }


  // A load fires one add-comp per component; sync once at the end instead.
  onCommand(cmd) {
    if (cmd == 'begin-load') return void (this.loading = true)
    if (cmd == 'end-load') this.loading = false
    if (!this.loading && RESCAN.has(cmd)) this.sync()
  }


  // Bring the live mappings in line with the graph
  sync() {
    const seen = new Set()

    const walk = (comps, prefix) => {
      for (const [id, comp] of Object.entries(comps || {})) {
        const path = prefix ? `${prefix}/${id}` : id

        // A mapping set through a compound's face lives on the leaf behind it,
        // which this walk reaches on its own; the face copy is the same port a
        // second time (see derivedFace).
        if (!derivedFace(comp))
          for (const [port, cfg] of Object.entries(comp.inputs || {}))
            if (cfg.midi) {
              const key = `${path}.${port}`
              seen.add(key)
              this._map(key, path, port, cfg)
            }

        walk(comp.data?.graph?.components, path)
      }
    }

    walk(this.history.graph?.components, '')

    for (const key of [...this.mapped.keys()])
      if (!seen.has(key)) this._drop(key)
  }


  destroy() {
    for (const key of [...this.mapped.keys()]) this._drop(key)
  }


  // Ensure one mapping for this input.  A re-added component (rename, undo)
  // brings a new config object, so the identity of `cfg` matters as much as the
  // mapping state.
  _map(key, path, port, cfg) {
    const cur = this.mapped.get(key)

    if (cur) {
      if (cur.cfg == cfg && cur.mapping.matches(cfg.midi)) {
        // Follow a value set elsewhere, so a relative encoder picks up from
        // where the port actually is
        cur.mapping.set(toPercent(cfg, cfg.value ?? 0))
        return
      }
      this._drop(key)
    }

    const entry   = {path, port, cfg}
    entry.mapping = this.engine.mapMIDI(cfg.midi, value => this._apply(entry, value))
    if (!entry.mapping) return              // unusable mapping state

    entry.mapping.set(toPercent(cfg, cfg.value ?? 0))
    this.mapped.set(key, entry)
  }


  _drop(key) {
    const entry = this.mapped.get(key)
    if (!entry) return
    clearTimeout(entry.timer)
    entry.mapping.unmap()
    this.mapped.delete(key)
  }


  // A control moved: drive the port now, and record one undo step per gesture
  // (a controller sends a stream of messages, not an edit each).
  _apply(entry, value) {
    const {cfg, path, port} = entry
    const val = fromPercent(cfg, value)

    if (entry.timer == undefined) entry.start = cfg.value
    else clearTimeout(entry.timer)

    cfg.value = val                         // what the controls display
    if (cfg._index != undefined)
      this.engine.sendMsg(MsgType.VALUE, cfg._index, val)

    entry.timer = setTimeout(() => {
      entry.timer = undefined
      if (entry.start != cfg.value)
        this.command('set-value',
          {id: path, port, start: entry.start, end: cfg.value})
    }, COMMIT_MS)
  }
}
