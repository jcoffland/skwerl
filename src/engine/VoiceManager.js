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
    this.ctx       = ctx
    this.count     = 0
    this.notes     = {}
    this.listeners = new Set
    this.nVoices   = ctx.nVoices

    this.voices    = ctx.voices    = []
    this.voicesOut = ctx.voicesOut = []
    for (let vo = 0; vo < ctx.nVoices * 2; vo++) {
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


  _voiceOff(voice) {
    if (!voice.on) return
    delete this.notes[voice.noteID]
    voice.on     = false
    voice.noteID = null
  }


  _voiceOn(voice, note, velocity) {
    this._voiceOff(voice)
    this.notes[note] = voice
    voice.noteID     = note
    voice.on         = true
    voice.state      = NEW
    voice.live       = true
    voice.count      = this.count++
    voice.freq.fill(this.noteToFreq(note))
    voice.note.fill(note)
    voice.vel.fill(velocity)
  }


  _noteOff(note) {
    const voice = this.notes[note]
    if (voice) this._voiceOff(voice)
  }


  _noteOn(note, velocity) {
    if (this.notes[note]) return
    const vo    = this._nextVoice()
    const voice = this.voices[vo]
    this._voiceOn(voice, note, velocity)
    this.ctx.lastVoice = vo
  }


  onMIDINote(data, ctx) {
    const {channel, note, velocity, on} = data

    if (channel != ctx.midiCH) return

    if (on) this._noteOn(note, velocity)
    else this._noteOff(note)

    // Turn off old voices if we have too many
    let nOn = 0
    let lruVoice
    let minCount = Infinity
    for (let vo = 0; vo < this.voices.length; vo++) {
      const voice = this.voices[vo]
      if (voice.on) {
        nOn++
        if (voice.count < minCount) {
          minCount = voice.count
          lruVoice = vo
        }
      }
    }

    if (ctx.nVoices < nOn) this._voiceOff(this.voices[lruVoice])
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

      switch (voice.state) {
      case NEW:
        voice.gate.fill(1)
        voice.gate[0] = 0
        voice.isNew   = true
        voice.state   = ACTIVE
        break

      case ACTIVE:
        voice.gate.fill(voice.on ? 1 : 0)
        voice.isNew   = false
        if (!voice.live) {
          voice.state = GRACE
          voice.last  = ctx.time
        }
        break

      case GRACE:
        if (voice.last + 0.05 < ctx.time) {
          voice.gate.fill(0)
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

      // An audio component will remark the voice "live" if it still is.
      voice.live = voice.on
    }
  }


  process(ctx) {
    this.processInputs(ctx)
    this.processOutputs(ctx)
  }
}
