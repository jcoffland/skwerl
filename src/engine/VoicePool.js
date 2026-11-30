// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {noteToFreq} from './note.js'


export const IDLE   = 0
export const NEW    = 1
export const ACTIVE = 2
export const GRACE  = 3


export class Voice {
  constructor() {
    this.state    = IDLE
    // What the engine measured actually reaches the output for this voice:
    // 1 sounding, -1 silent, 0 nothing measured (see BufferEngine.measure)
    this.measured = 0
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
// `null` means the two are the SAME set of voices: they line up exactly, they
// go active and idle together, and an audio input can simply BE the source's
// buffer.  Anything else gets a map -- one indexed load per voice -- and the
// reader must also check that the source voice is active, because two different
// sets do not go idle together (see BufferEngine).
//
//   same set                   identity   (null)
//   src is an ancestor of dst  v / N      a stack replicates each parent voice
//   dst is an ancestor of src  v * N      ...and a stack collapse reads the
//                                         first of each group
//   src is one voice wide      0          mono broadcasts to every voice
//   otherwise                  v or -1    index for index, ABSENT past the
//                                         source's width
//
// That last line is the one that makes widths work: voice 3 of a 4-voice mixer
// holds only what actually has a voice 3.  A narrower poly source is missing
// there, not smeared across it -- broadcasting voice 0 would put one note's
// audio under every other note's.
//
// `summed` says the destination ADDS what arrives to something else: a mixer's
// audio inputs to each other, an Audio Out's or a collapse's across the voices.
// There a mono source takes the same route as a narrow poly one -- voice 0 and
// nowhere else -- because a broadcast hands every voice an identical copy for
// the sum to multiply, and a mono patch got louder by the number of keys held
// somewhere else in the project.  Anything that PROCESSES per voice broadcasts
// as before: a paraphonic VCA, a per-voice filter, a ring modulator's carrier.
// The copies come out different there, which is the point of making them.
//
// A chain of stacks multiplies, so the factor is the product of everything
// between the two -- which is why this walks the parent links rather than
// looking at one `stack`.
export const ABSENT = -1

export function voiceMap(src, dst, summed = false) {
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

  const w = src.voices.length
  if (w == 1 && !summed) return map   // all zeros: mono broadcasts voice 0

  for (let v = 0; v < n; v++) map[v] = v < w ? v : ABSENT
  return map
}


// A held note, keyed by the channel it arrived on as well as its number.  Two
// things follow.  A source listening omni hears the same note from two devices
// as two notes rather than one blocking the other, and a note-off finds the one
// that was TAKEN rather than whatever is held under that number now -- so
// changing a MIDI In's channel cannot strand what it is already holding.
const noteID = (chan, note) => chan * 128 + note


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
    this.nVoices   = limit
    this.lastVoice = 0
    this.parent    = parent
    this.stack     = stack

    this.voices    = []
    for (let vo = 0; vo < size; vo++) this.voices.push(new Voice)

    if (keep) this.voices[0].keep = true
  }


  reset() {
    this.count = 0
    this.notes = {}
    for (const voice of this.voices) {
      voice.state    = IDLE
      voice.on       = false
      voice.measured = 0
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


  _voiceOff(voice) {
    if (!voice.on) return
    delete this.notes[voice.noteID]
    voice.on     = false
    voice.noteID = null
  }


  _voiceOn(voice, id, note, velocity) {
    this._voiceOff(voice)
    this.notes[id] = voice
    voice.noteID   = id
    voice.on       = true
    voice.state    = NEW
    voice.live     = true
    voice.count    = this.count++
    voice.freq.fill(noteToFreq(note))
    voice.note.fill(note)
    voice.vel.fill(velocity)
  }


  noteOff(chan, note) {
    const voice = this.notes[noteID(chan, note)]
    if (voice) this._voiceOff(voice)
  }


  noteOn(chan, note, velocity) {
    const id = noteID(chan, note)
    if (this.notes[id]) return
    const vo    = this._nextVoice()
    const voice = this.voices[vo]
    this._voiceOn(voice, id, note, velocity)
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
        // `live` is the gate, or a component that KNOWS it is still sounding --
        // an envelope in its release.  That beats a measurement, which cannot
        // tell a release tail from a tremolo passing through zero.  Failing
        // that it is what actually reaches the output; nothing measured at all
        // means nothing to keep it for.
        if (!voice.live && voice.measured <= 0) {
          voice.state = GRACE
          voice.last  = ctx.time
        }
        break

      case GRACE:
        // A dip below the threshold need not be the end of it: audible again,
        // or claimed again, and the voice carries on rather than being cut.
        if (voice.live || 0 < voice.measured) {
          voice.state = ACTIVE
          break
        }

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

      // A component marks the voice live again if it knows it still is; the
      // engine re-measures what reaches the output.  Both are per block.
      voice.live     = voice.on
      voice.measured = 0
    }
  }


  process(ctx) {this.processInputs(ctx)}
}


// The pool a Voice Stack introduces: `n` voices for every one of its parent's,
// laid out parent-major so a parent's copies are contiguous and `voiceMap` is
// a divide.  There is no lifecycle of its own to run -- the voices ARE the
// parent's, so they come and go with it.
export function stackPool(ctx, parent, n) {
  const pool = new VoicePool(ctx, {size: 0, limit: parent.nVoices * n,
    parent, stack: n})

  for (let v = 0; v < parent.voices.length * n; v++)
    pool.voices.push(new StackVoice(parent.voices[(v / n) | 0]))

  return pool
}
