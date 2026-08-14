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


// A stacked domain's voice.  `stack` of these share each parent voice, so the
// note bundle is read straight through rather than copied every block -- and
// `live` writes back, so an envelope running in a stacked voice still holds its
// parent alive through its release.
class StackVoice {
  constructor(parent) {this.parent = parent}

  get state()  {return this.parent.state}
  get keep()   {return this.parent.keep}
  get active() {return this.parent.active}
  get on()     {return this.parent.on}
  get isNew()  {return this.parent.isNew}
  get gate()   {return this.parent.gate}
  get freq()   {return this.parent.freq}
  get vel()    {return this.parent.vel}
  get note()   {return this.parent.note}
  get live()   {return this.parent.live}
  set live(v)  {this.parent.live = v}
}


// How a destination voice finds the source voice it reads.
//
// `null` means the same index: one pool, so the two line up exactly and an
// audio input can simply BE the source's buffer.  Otherwise every destination
// voice gets an index into the source's -- one indexed load per voice, in place
// of the mono/poly branch this replaced.
//
//   same pool                  identity   (null)
//   src is an ancestor of dst  v / N      a stack replicates each parent voice
//   dst is an ancestor of src  v * N      ...and a stack collapse reads the
//                                         first of each group
//   unrelated                  0          one voice broadcast to all
//
// A chain of stacks multiplies, so the factor is the product of everything
// between the two -- which is why this walks the parent links rather than
// looking at one `stack`.
export function voiceMap(src, dst) {
  if (src === dst) return null

  const n   = dst.voices.length
  const map = new Int32Array(n)

  // Widening: dst sits below src, so divide out the stacks in between
  let div = 1
  for (let p = dst; p; p = p.parent) {
    if (p === src) {
      for (let v = 0; v < n; v++) map[v] = (v / div) | 0
      return map
    }
    div *= p.stack
  }

  // Narrowing: src sits below dst
  let mul = 1
  for (let p = src; p; p = p.parent) {
    if (p === dst) {
      for (let v = 0; v < n; v++) map[v] = v * mul
      return map
    }
    mul *= p.stack
  }

  return map    // unrelated domains: every voice reads voice 0
}


// A pool of voices with allocation and gate/grace lifecycle.  A pool is owned
// by a voice domain; VoiceManager drives the global (MIDI) pool, while poly
// note sources (e.g. PianoRoll) own and drive their own pool.
//
// `parent`/`stack` are set by a Voice Stack: the pool holds `stack` voices for
// each of its parent's, and `voiceMap` above is how the two are read across.
export default class VoicePool {
  constructor(ctx, {size = ctx.nVoices * 2, limit = ctx.nVoices, keep = false,
      parent = null, stack = 1} = {}) {
    this.ctx       = ctx
    this.count     = 0
    this.notes     = {}
    this.listeners = new Set
    this.nVoices   = limit
    this.lastVoice = 0
    this.parent    = parent
    this.stack     = stack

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


  // The voice most recently started, in THIS pool's indices.  A stacked pool
  // allocates nothing of its own -- its voices are its parent's -- so nothing
  // ever sets its `lastVoice` and it would read 0 for ever.  Follow the parent
  // instead, mapped to the first of that voice's group.
  get current() {
    return this.parent ? this.parent.current * this.stack : this.lastVoice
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


// The pool a Voice Stack introduces: `n` voices for every one of its parent's,
// laid out parent-major so a parent's copies are contiguous and `voiceMap` is
// a divide.  There is no lifecycle of its own to run -- the voices ARE the
// parent's, so they come and go with it.
export function stackPool(ctx, parent, n) {
  const pool = new VoicePool(ctx, {size: 0, limit: parent.nVoices * n,
    parent, stack: n})

  for (let v = 0; v < parent.voices.length * n; v++) {
    pool.voices.push(new StackVoice(parent.voices[(v / n) | 0]))
    pool.voicesOut.push(new Voice)
  }

  return pool
}
