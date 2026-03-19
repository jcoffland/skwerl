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

    if (cmd === 0xb0 && data1 < 32) {
      if (this.detected.has(id)) {
        const ctrl = this.detected.get(id)
        let delta  = 0
        const sens = 0.0025

        switch (ctrl.mode) {
        case 'rel1': delta = data2 - 64;                         break
        case 'rel2': delta = 64 < data2 ? data2 - 128 : data2;   break
        case 'rel3': delta = data2 < 64 ? data2 : -(data2 - 64); break
        case 'abs':  ctrl.value = data2 / 127;                   break
        }

        if (delta)
          ctrl.value = Math.max(0, Math.min(1, ctrl.value + delta * sens))

        // Notify global and targeted subscribers
        this.listeners.control.forEach(cb => cb(id, ctrl.value))
        if (this.mapped.has(id))
          this.mapped.get(id).forEach(cb => cb(ctrl.value))

      } else {
        if (this.active.id !== id) this.active = {id, vals: []}

        this.active.vals.push(data2)
        if (this.active.vals.length === 3) {
          this.lastMoved = id
          const mode     = this.detect(this.active.vals)
          this.detected.set(id, {mode, value: 0})
        }
      }
    }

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
    const id = state?.id ?? this.lastMoved
    if (!id) return

    if (!this.mapped.has(id)) this.mapped.set(id, new Set())
    this.mapped.get(id).add(callback)

    if (state) this.detected.set(id, {mode: state.mode, value: 0})
    const ctrl = this.detected.get(id)

    return {
      state: {id, mode: ctrl.mode},
      set: value => ctrl.value = value,
      unmap: () => this.unmap(id, callback)
    }
  }


  on (type, cb) {this.listeners[type].add(cb)}
  off(type, cb) {this.listeners[type].delete(cb)}
}
