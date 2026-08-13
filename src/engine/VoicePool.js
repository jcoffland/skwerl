export const IDLE   = 0
export const NEW    = 1
export const ACTIVE = 2
export const GRACE  = 3


export class Voice {
  constructor() {
    this.state = IDLE
    this.gate  = new Float32Array(_BLOCK_)
    this.freq  = new Float32Array(_BLOCK_)
    this.vel   = new Float32Array(_BLOCK_)
    this.note  = new Float32Array(_BLOCK_)
  }


  get active() {return this.state != IDLE || this.keep}
}


// A pool of voices with allocation and gate/grace lifecycle.  A pool is owned
// by a voice domain; VoiceManager drives the global (MIDI) pool, while poly
// note sources (e.g. PianoRoll) own and drive their own pool.
export default class VoicePool {
  constructor(ctx, {size = ctx.nVoices * 2, limit = ctx.nVoices, keep = false}
      = {}) {
    this.ctx       = ctx
    this.count     = 0
    this.notes     = {}
    this.listeners = new Set
    this.nVoices   = limit
    this.lastVoice = 0

    this.voices    = []
    this.voicesOut = []
    for (let vo = 0; vo < size; vo++) {
      this.voices.push(new Voice)
      this.voicesOut.push(new Voice)
    }

    if (keep) this.voices[0].keep = true
  }


  reset() {
    this.count = 0
    this.notes = {}
    for (const voice of this.voices) {
      voice.state = IDLE
      voice.on    = false
    }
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


  addNoteListener(listener)    {this.listeners.add(listener)}
  removeNoteListener(listener) {this.listeners.delete(listener)}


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


  noteOff(note) {
    const voice = this.notes[note]
    if (voice) this._voiceOff(voice)
  }


  noteOn(note, velocity) {
    if (this.notes[note]) return
    const vo    = this._nextVoice()
    const voice = this.voices[vo]
    this._voiceOn(voice, note, velocity)
    this.lastVoice = vo
    this._enforceLimit()
  }


  // Turn off the oldest voice while more than nVoices are held
  _enforceLimit() {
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

    if (this.nVoices < nOn) this._voiceOff(this.voices[lruVoice])
  }


  processOutputs(ctx) {
    for (let vo = 0; vo < this.voices.length; vo++) {
      const voice = this.voicesOut[vo]

      // A MIDI Out only writes the voices that are running, so an idle one has
      // nothing new to say.  The one thing still owed is a note-off for
      // anything it was holding when its voice went away -- without it the
      // note hangs on the device forever.
      if (!this.voices[vo].active) {
        if (voice.on) {
          voice.on = false
          this.sendMIDINote(
            {channel: 0, note: voice._note, velocity: 0, on: false})
        }
        continue
      }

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
              this.lastVoice = vo
              last = voice.count
            }
          }
        }
        break
      }

      // An audio component will mark the voice "live" if it still is.
      voice.live = voice.on
    }
  }


  process(ctx) {
    this.processInputs(ctx)
    this.processOutputs(ctx)
  }
}
