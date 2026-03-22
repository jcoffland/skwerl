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
    this.inputs    = new Map()
    this.outputs   = new Map()
    this.active    = {id: null, vals: []}
    this.detected  = new Map()
    this.listeners = {note: new Set(), control: new Set()}
    this.mapped    = new Map()
  }


  async init() {
    try {
      this.midi = await navigator.requestMIDIAccess({sysex: true})
      this.midi.onstatechange = () => this.scan()
      this.scan()

    } catch (e) {console.error('MIDI denied:', e)}
  }


  get devices() {
    return {
      inputs:  [...this.inputs.values()],
      outputs: [...this.outputs.values()],
    }
  }


  scan() {
    // TODO This mapping could fail if two MIDI devices have the same `id`
    for (const input of this.midi.inputs.values()) {
      const id = `${input.manufacturer}-${input.name}`
      if (this.inputs.has(id)) continue

      input.onmidimessage = e => this.handle(id, e.data)
      this.inputs.set(id, input)
    }

    for (const output of this.midi.outputs.values()) {
      const id = `${output.manufacturer}-${output.name}`
      if (this.outputs.has(id)) continue
      this.outputs.set(id, output)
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
    const [status, data1, data2] = data
    const cmd     = status & 0xf0
    const channel = status & 0x0f
    const id      = `${deviceId}-${channel}-${data1}`

    // Control messages
    if (cmd === 0xb0 && data1 < 32) {
      if (this.detected.has(id)) {
        const mode = this.detected.get(id)
        this.lastMoved = {id, mode}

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
        }
      }
    }

    // Note messages
    if (cmd === 0x90 || cmd === 0x80) {
      const note     = data1
      const velocity = data2
      const isOn     = cmd === 0x90 && 0 < velocity
      const data     = {dev: deviceId, channel, note, velocity, isOn}
      this.listeners.note.forEach(cb => cb(data))
    }
  }


  unmap(id, callback) {
    const set = this.mapped.get(id)
    if (!set) return
    set.delete(callback)
    if (!set.size) this.mapped.delete(id)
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
