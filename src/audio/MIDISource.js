export default class MIDISource {
  constructor(ctx) {
    this.ch     = 0
    this.voices = new Array(ctx.voices)
    this.count  = 0
    this.notes  = {}

    for (let vo = 0; vo < ctx.voices; vo++)
      this.voices[vo] = {gate: 0, freq: 0, pulse: false}
  }


  static get config() {
    return {
      name:    'MIDI',
      width:   1,
      height:  1,
      inputs: {
        channel: {
          min:     0,
          max:     255,
          step:    1,
          default: 0,
        }
      },
      outputs: {
        freq: {type: 'scalar'},
        gate: {type: 'signal'},
      },
      ui: [{input: 'channel', ui: 'knob', format: 'int'}],
    }
  }


  _nextVoice() {
    let lruVoice
    let minCount = Infinity

    for (let vo = 0; vo < this.voices.length; vo++) {
      const voice = this.voices[vo]
      if (!voice.gate) return voice
      if (voice.count < minCount) {
        minCount = voice.count
        lruVoice = voice
      }
    }

    return lruVoice
  }


  handleMIDI(data, ctx) {
    const [status, note, velocity] = data
    const type    = status & 0xf0
    const channel = status & 0x0f

    if (channel != this.ch) return

    // Note off
    if ((type == 0x80 || velocity <= 0) && this.notes[note] != undefined) {
      this.notes[note].gate = 0
      delete this.notes[note]
    }

    // Note on
    if (type == 0x90 && this.notes[note] == undefined) {
      const voice = this.notes[note] = this._nextVoice()
      voice.freq  = 440 * Math.pow(2, (note - 69) / 12)
      voice.pulse = true
      voice.gate  = 1
      voice.count = this.count++

      if (++this.voice == ctx.voices) this.voice = 0
    }
  }


  process(inputs, outputs, ctx) {
    this.ch = inputs.channel[0]

    for (let vo = 0; vo < ctx.voices; vo++) {
      const voice = this.voices[vo]
      outputs.freq[vo] = voice.freq
      outputs.gate[vo].fill(voice.gate)

      if (voice.pulse) outputs.gate[vo][0] = 0
      voice.pulse = false
    }
  }
}
