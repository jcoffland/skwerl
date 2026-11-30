// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {toPercent, fromPercent, glides} from './portScale.js'
import {SOURCES, mappedPorts}    from './portConfig.js'


// How long a mapped control must be still before its move becomes one undo step
const COMMIT_MS = 1000

// Commands that can add, remove or re-point a mapping
const RESCAN = new Set(
  ['add-comp', 'del-comp', 'set-value', 'edit', 'reset', 'end-load'])

// Where a live mapping is bound, per source.  That and the key on the port are
// the whole of what a source is: the walk, the scaling, the value push and the
// one undo step per gesture below know nothing about MIDI or gamepads.
const BIND = {
  midi: (engine, state, cb) => engine.mapMIDI(state, cb),
  pad:  (engine, state, cb) => engine.mapPad(state, cb),
}


// Owner of the live control mappings.  A mapping belongs to the component, not
// to a knob: `config.inputs[<port>].midi` and `.pad` are the source of truth,
// and this drives the input whether or not a control for it is on screen -- an
// input inside a compound, or the whole project while a subgraph is open.
// Controls only display the value that comes back.
//
// Web MIDI and the Gamepad API are both main-thread only, so this sits beside
// the engine and drives the worker by message index, which is per-port and
// independent of nesting.  The undoable commit needs the component's path id,
// so the walk tracks it.
export default class CtrlMap {
  // `history` is the graph to follow (never a library-edit scratch graph: a
  // mapping belongs to a setup, not to a published component).  `command`
  // issues an undoable graph command.
  constructor(engine, history, command) {
    this.engine   = engine
    this.history  = history
    this.command  = command
    this.mapped   = new Map()     // `<path>.<port>.<source>` -> entry
    this.loading  = false
    this.listener = cmd => this.onCommand(cmd)

    history.addListener(this.listener)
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
    const seen  = new Set()
    const ports = new Set()

    const walk = (comps, prefix) => {
      for (const [id, comp] of Object.entries(comps || {})) {
        const path = prefix ? `${prefix}/${id}` : id

        // A compound's face is walked like anything else, and a face port a
        // mapping was made ON is where that mapping lives.  Reaching the same
        // port twice is what `ports` prevents (see mappedPorts) -- a face
        // FIRST, so what the user mapped is what an undo step names.
        for (const src of SOURCES)
          for (const [port, cfg] of mappedPorts(comp, src, ports)) {
            const key = `${path}.${port}.${src}`
            seen.add(key)
            this._map(key, path, port, cfg, src)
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
  _map(key, path, port, cfg, src) {
    const cur = this.mapped.get(key)

    if (cur) {
      if (cur.cfg == cfg && cur.mapping.matches(cfg[src])) {
        // Follow a value set elsewhere, so a relative encoder picks up from
        // where the port actually is
        cur.mapping.set(toPercent(cfg, cfg.value ?? 0))
        return
      }
      this._drop(key)
    }

    const entry   = {path, port, cfg}
    entry.mapping = BIND[src](this.engine, cfg[src], v => this._apply(entry, v))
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
      this.engine.sendValue(cfg._index, val, glides(cfg))

    // The port's other source follows now, not at the commit: a relative
    // control turned meanwhile would carry on from where the port was
    for (const e of this.mapped.values())
      if (e.cfg == cfg) e.mapping.set(value)

    entry.timer = setTimeout(() => {
      entry.timer = undefined
      if (entry.start != cfg.value)
        this.command('set-value',
          {id: path, port, start: entry.start, end: cfg.value})
    }, COMMIT_MS)
  }
}
