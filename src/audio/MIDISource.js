class MIDISource {
  constructor(data) {
    this.ch     = data.params?.channel || 0
    this.freq   = 0
    this.gate   = 0
    this.pulse  = false
    this.notes  = {}

    this.inputs  = {}
    this.outputs = {
      freq: {kind: 'control'},
      gate: {kind: 'control'}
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

export default MIDISource