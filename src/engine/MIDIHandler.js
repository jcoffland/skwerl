// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {velFromMIDI, velToMIDI} from './note.js'


// A control's id is `<device>-<channel>-<cc>`, built in handle() below; the
// device may itself contain dashes.  Anything naming a control to the user
// takes it apart through these -- the map dialog and a control's own popup.
export const parseControl = id => {
  const p = id.split('-')
  return {
    id,
    cc:      +p.at(-1),
    channel: +p.at(-2),
    device:  p.slice(0, -2).join('-'),
  }
}


export const controlLabel = id => {
  const c = parseControl(id)
  return `CC ${c.cc} · Ch ${c.channel + 1}`
}


class MIDIMapping {
  constructor(id, mode, cb, handler) {
    this.id      = id
    this.mode    = mode
    this.cb      = cb
    this.handler = handler
    this.value   = 0
    this.sens    = 0.0025
  }


  get state() {return {id: this.id, mode: this.mode, sens: this.sens}}


  update(data) {
    let delta
    let value = this.value

    switch (this.mode) {
    case 'rel1': delta = data - 64;                       break
    case 'rel2': delta = 64 < data ? data - 128 : data;   break
    case 'rel3': delta = data < 64 ? data : -(data - 64); break
    case 'abs':  value = data / 127;                 break
    }

    if (delta) value = Math.max(0, Math.min(1, value + delta * this.sens))

    if (value !== this.value) this.cb(this.value = value)
  }


  set(value) {this.value = value}
  unmap() {this.handler.unmap(this.id, this.cb)}
  matches(state) {return JSON.stringify(this.state) == JSON.stringify(state)}
  equal(o) {return this.matches(o.state)}
}


export default class MIDIHandler {
  constructor() {
    this.midi      = null
    this.lastMoved = null
    this.inputDev  = 'Any'
    this.inputs    = new Map()
    this.outputs   = new Map()
    this.active    = {id: null, vals: []}
    this.detected  = new Map()
    this.listeners = {note: new Set(), control: new Set()}
    this.mapped    = new Map()
    this.armed     = null           // pending MIDI-learn {callback, onBound}
    this.held      = new Set()      // notes sent out and not yet ended
    this.names     = new Map()      // stable port id -> friendly device name
    this.onUnload  = () => this.allNotesOff()

    window.addEventListener('beforeunload', this.onUnload)
  }


  async init() {
    try {
      this.midi = await navigator.requestMIDIAccess({sysex: true})
      this.midi.onstatechange = () => this.scan()
      this.scan()

    } catch (e) {console.error('MIDI denied:', e)}
  }


  // Every requestMIDIAccess() hands back its own MIDIInput objects, so a new
  // handler's binding does not replace this one's: left alone, a discarded
  // handler goes on delivering notes to whatever it closed over -- in dev, one
  // more dead engine per reload.  Unbound here rather than left to the GC,
  // which cannot collect a port the platform still holds.
  close() {
    this.allNotesOff()

    for (const dev of this.inputs.values()) dev.onmidimessage = null
    if (this.midi) this.midi.onstatechange = null
    window.removeEventListener('beforeunload', this.onUnload)

    this.midi = this.outputDev = null
    this.inputs.clear()
    this.outputs.clear()
    this.listeners.note.clear()
    this.listeners.control.clear()
  }


  setInput(dev)  {this.inputDev  = dev}



  setOutput(dev) {
    if (this.outputDev?.id == dev) return
    this.allNotesOff()
    this.outputDev = this.outputs.get(dev)
  }


  getDeviceID(dev) {return `${dev.manufacturer || 'Generic'}-${dev.name}`}


  // Value = the port's stable id (used in control ids); label = friendly name
  getDevInfo(dev) {return {id: dev.id, label: this.getDeviceID(dev)}}


  // Arrays rather than the iterators' own `map`, which is recent enough that
  // node cannot run this getter -- and a device list nothing can test is how
  // `outputs` came to be built from `this.inputs`, which left MIDI Out with no
  // selectable value that resolved to a real port.
  get devices() {
    const all  = {id: 'Any', label: 'Any'}
    const info = dev => this.getDevInfo(dev)

    return {
      inputs:  [all, ...[...this.inputs.values()].map(info)],
      outputs: [...this.outputs.values()].map(info),
    }
  }


  scan() {
    // Key by the port's stable id — the manufacturer/name can change across
    // statechange scans, which would split one device into two control ids
    for (const dev of this.midi.inputs.values()) {
      this.names.set(dev.id, this.getDeviceID(dev))
      if (this.inputs.has(dev.id)) continue
      dev.onmidimessage = e => this.handle(dev.id, e.data)
      this.inputs.set(dev.id, dev)
    }

    for (const dev of this.midi.outputs.values()) {
      this.names.set(dev.id, this.getDeviceID(dev))
      if (this.outputs.has(dev.id)) continue
      this.outputs.set(dev.id, dev)
    }
  }


  detect(vals) {
    const [v1, v2, v3] = vals
    const max = Math.max(...vals)
    const min = Math.min(...vals)

    if (vals.every(v => 60 <= v && v <= 68)) return 'rel1'
    if (min < 10 && 115 < max) return 'rel2'
    if (vals.some(v => v < 10) && vals.some(v => 65 <= v && v <= 75))
      return 'rel3'

    return 'abs'
  }


  handle(deviceId, data) {
    if (this.inputDev != 'Any' && deviceId != this.inputDev &&
        this.names.get(deviceId) != this.inputDev) return

    const [status, data1, data2] = data
    const cmd     = status & 0xf0
    const channel = status & 0x0f
    const id      = `${deviceId}-${channel}-${data1}`

    // Control messages
    if (cmd === 0xb0) {
      if (this.detected.has(id)) {
        const mode = this.detected.get(id)
        this.lastMoved = {id, mode}
        this.tryLearn(id, mode)

        // Notify global and targeted subscribers
        this.listeners.control.forEach(cb => cb(id, mode, data1, data2))
        if (this.mapped.has(id))
          this.mapped.get(id).forEach(mapping => mapping.update(data2))

      } else {
        if (this.active.id !== id) this.active = {id, vals: []}

        this.active.vals.push(data2)
        if (this.active.vals.length === 3) {
          const mode     = this.detect(this.active.vals)
          this.lastMoved = {id, mode}
          this.detected.set(id, mode)
          this.tryLearn(id, mode)
        }
      }
    }

    // Note messages
    // Velocity comes off the wire as a byte and goes onto the app's wires as
    // 0..1 (see note.js).  This is one of the two edges that convert it.
    if (cmd === 0x90 || cmd === 0x80) {
      const note     = data1
      const velocity = velFromMIDI(data2)
      const on       = cmd === 0x90 && 0 < data2
      const data     = {dev: deviceId, channel, note, velocity, on}
      this.listeners.note.forEach(cb => cb(data))
    }
  }


  // Every note this side has started and not yet ended.  Kept here because this
  // is the one place they all pass through: a MIDI Out's own record of what it
  // is holding lives on the audio thread, where a stop rebuilds the graph and
  // takes it with it, and a pause simply stops running the component that would
  // have sent the off.  Either way the device is left holding the note.
  //
  // An explicit off per held note first, since that is what every device
  // honours; the all-notes-off after it is the backstop for anything the count
  // missed, and reaches notes this side never started.
  allNotesOff() {
    if (!this.outputDev) return

    for (const key of this.held)
      this.outputDev.send([0x80 + (key >> 7), key & 0x7f, 0])
    this.held.clear()

    for (let ch = 0; ch < 16; ch++)
      this.outputDev.send([0xb0 + ch, 123, 0])
  }


  sendNote(data) {
    if (!this.outputDev) return
    const {channel = 0, note, velocity, on} = data
    const msg = [(on ? 0x90 : 0x80) + channel, note, velToMIDI(velocity)]

    // A note on at velocity 0 is an off by convention, and velToMIDI can round
    // one there -- so what was sent decides, not what was asked for
    if (on && msg[2]) this.held.add(channel * 128 + note)
    else this.held.delete(channel * 128 + note)

    this.outputDev.send(msg)
  }


  unmap(id, callback) {
    const set = this.mapped.get(id)
    if (!set) return
    set.delete(callback)
    if (!set.size) this.mapped.delete(id)
  }


  // Arm MIDI-learn: the next control moved binds to `callback`.  onBound gets
  // the new mapping, or null if this arm is superseded or cancelled.
  learn(callback, onBound) {
    if (this.armed) this.armed.onBound?.(null)
    this.armed = {callback, onBound}
  }


  cancelLearn() {this.armed = null}


  tryLearn(id, mode) {
    if (!this.armed) return
    const {callback, onBound} = this.armed
    this.armed = null
    onBound?.(this.map({id, mode}, callback))
  }


  map(state, callback) {
    let {id, mode} = state ?? this.lastMoved ?? {}
    if (typeof id != 'string' || typeof mode != 'string') return

    const mapping = new MIDIMapping(id, mode, callback, this)

    if (!this.mapped.has(id)) this.mapped.set(id, new Map())
    this.mapped.get(id).set(callback, mapping)

    if (!this.detected.has(id)) this.detected.set(id, mode)

    return mapping
  }


  on (type, cb) {this.listeners[type].add(cb)}
  off(type, cb) {this.listeners[type].delete(cb)}
}
