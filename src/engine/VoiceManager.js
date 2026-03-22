const IDLE   = 0
const NEW    = 1
const ACTIVE = 2
const GRACE  = 3


class Voice {
  constructor() {
    this.state = IDLE
    this.gate  = new Float32Array(_BLOCK_)
    this.freq  = new Float32Array(_BLOCK_)
    this.vel   = new Float32Array(_BLOCK_)
    this.note  = new Float32Array(_BLOCK_)
  }


  get active() {return this.state != IDLE || this.keep}
}


export default class VoiceManager {
  constructor(ctx) {
    this.count     = 0
    this.notes     = {}
    this.listeners = new Set

    this.voices = ctx.voices = []
    this.voicesOut = ctx.voicesOut = []
    for (let vo = 0; vo < ctx.nVoices; vo++) {
      this.voices.push(new Voice)
      this.voicesOut.push(new Voice)
    }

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
  freqToNote(freq) {return Math.round(69 + 12 * Math.log2(freq / 440))}


  addNoteListener(listener) {this.listeners.add(listener)}
  removeNoteListener(listener) {this.listeners.remove(listener)}


  sendMIDINote(data) {
    for (let listener of this.listeners)
      listener(data)
  }


  onMIDINote(data, ctx) {
    const {channel, note, velocity, on} = data

    if (channel != ctx.midiCH) return

    // Note off
    if (!on && this.notes[note] != undefined) {
      this.notes[note].on = false
      delete this.notes[note]
    }

    // Note on
    if (on && this.notes[note] == undefined) {
      const vo      = this._nextVoice()
      ctx.lastVoice = vo
      const voice   = this.notes[note] = this.voices[vo]
      voice.freq.fill(this.noteToFreq(note))
      voice.note.fill(note)
      voice.vel.fill(velocity)
      voice.on      = true
      voice.state   = NEW
      voice.live    = true
      voice.count   = this.count++
    }
  }


  processOutputs(ctx) {
    for (let vo = 0; vo < this.voices.length; vo++) {
      const voice = this.voicesOut[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        if (0 < voice.gate[s] && !voice.on) {
          voice.on = true
          const freq     = voice.freq[s]
          const note     = freq ? this.freqToNote(freq) : voice.note[s]
          const velocity = voice.vel[s] || 0.707
          voice._note    = note
          this.sendMIDINote({channel: 0, note, velocity, on: true})
        }

        if (voice.gate[s] <= 0 && voice.on) {
          voice.on   = false
          const note = voice._note
          this.sendMIDINote({channel: 0, note, velocity: 0, on: false})
        }
      }
    }
  }


  processInputs(ctx) {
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


  process(ctx) {
    this.processInputs(ctx)
    this.processOutputs(ctx)
  }
}
