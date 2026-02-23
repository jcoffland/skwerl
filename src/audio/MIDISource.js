export default class MIDISource {
  constructor() {
    this.ch     = 0 // TODO fixed channel for now
    this.freq   = 0
    this.gate   = 0
    this.pulse  = false
    this.notes  = {}
  }


  get config() {
    return {
      width:   1,
      height:  1,
      outputs: {
        freq: {},
        gate: {},
      }
    }
  }


  handleMIDI(data) {
    const [status, note, velocity] = data
    const type    = status & 0xf0
    const channel = status & 0x0f

    if (channel != this.ch) return

    if (type == 0x80 || velocity <= 0) this.notes[note] = false
    else if (type == 0x90) {
      this.notes[note] = true
      this.freq  = 440 * Math.pow(2, (note - 69) / 12)
      this.pulse = true
    }

    if (Object.values(this.notes).filter(on => on).length) this.gate = 1
    else this.gate = 0
  }


  process(inputs, outputs, ctx) {
    outputs.freq.fill(this.freq)
    outputs.gate.fill(this.gate)

    if (this.pulse) {
      this.pulse = false
      outputs.gate[0] = 0
    }
  }
}
