const IDLE   = 0
const NEW    = 1
const ACTIVE = 2
const GRACE  = 3


class Voice {
  constructor() {
    this.gate  = new Float32Array(_BLOCK_)
    this.state = IDLE
    this.freq  = 0
    this.vel   = 0
    this.note  = 0
  }


  get active() {return this.state != IDLE || this.keep}
}


export default class VoiceManager {
  constructor(ctx) {
    this.count = 0
    this.notes = {}

    this.voices = ctx.voices = []
    for (let vo = 0; vo < ctx.nVoices; vo++)
      this.voices.push(new Voice)

    this.voices[0].keep = true
    ctx.lastVoice = 0
  }


  _nextVoice() {
    let lruVoice
    let minCount = Infinity

    for (let vo = 0; vo < this.voices.length; vo++) {
      const voice = this.voices[vo]

      if (voice.state == IDLE) return vo

      if (voice.count < minCount) {
        minCount = voice.count
        lruVoice = vo
      }
    }

    return lruVoice
  }


  noteToFreq(note) {return 440 * Math.pow(2, (note - 69) / 12)}


  onMIDI(data, ctx) {
    const {channel, note, velocity, isOn} = data

    if (channel != ctx.midiCH) return

    // Note off
    if (!isOn && this.notes[note] != undefined) {
      this.notes[note].on = false
      delete this.notes[note]
    }

    // Note on
    if (isOn && this.notes[note] == undefined) {
      const vo      = this._nextVoice()
      ctx.lastVoice = vo
      const voice   = this.notes[note] = this.voices[vo]
      voice.note    = note
      voice.vel     = velocity
      voice.freq    = this.noteToFreq(note)
      voice.on      = true
      voice.state   = NEW
      voice.live    = true
      voice.count   = this.count++
    }
  }


  process(ctx) {
    for (let vo = 0; vo < this.voices.length; vo++) {
      const voice = this.voices[vo]
      if (voice.state == IDLE) continue

      voice.gate.fill(voice.on ? 1 : 0)

      switch (voice.state) {
      case NEW:
        voice.gate[0] = 0
        voice.state   = ACTIVE
        break

      case ACTIVE:
        if (!voice.live) {
          voice.state = GRACE
          voice.last  = ctx.time
        }
        break

      case GRACE:
        if (voice.last + 0.05 < ctx.time) {
          voice.on    = false
          voice.state = IDLE

          // Find last voice
          let last = -1
          for (let vo = 0; vo < this.voices.length; vo++) {
            const voice = this.voices[vo]
            if (voice.active && last < voice.count) {
              ctx.lastVoice = vo
              last = voice.count
            }
          }
        }
        break
      }

      voice.live = false
    }
  }
}
