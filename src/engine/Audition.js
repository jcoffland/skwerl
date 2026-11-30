// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {ACTIVE}                 from './VoicePool.js'
import {GATE, FREQ, VEL, PRES}  from './note.js'
import {noteFreq}               from '../algo/noteSched.js'


// Notes held from an editor -- drawn, recorded, a key pressed -- sounded on
// voices the pattern is not using, polyphonically.  A Piano Roll has one, and
// so does each note lane of a Lanes (see audio/PianoRoll.js, NoteKind.end).
//
// Requests arrive as {n, on}, and n < 0 is all notes off.  They are queued and
// applied at the next block, which is where the voices can be chosen.
export default class Audition {
  constructor() {
    this.queue = []
    this.notes = new Map()      // note -> voice
  }


  push(v) {this.queue.push(v)}


  // Over the whole block, on `voices` (a pool's) out of the first `nv`, around
  // the ones `playing` already holds
  write(out, voices, nv, playing) {
    const pn = this.notes

    for (const req of this.queue) {
      if (req.n < 0) pn.clear()
      else if (req.on) {
        if (!pn.has(req.n)) pn.set(req.n, this.spare(nv, playing))
      } else pn.delete(req.n)
    }
    this.queue.length = 0

    for (const [n, v] of pn) {
      const note = out[v]
      note[GATE].fill(1)
      note[FREQ].fill(noteFreq(n))
      note[VEL].fill(0.8)
      note[PRES].fill(0)
      voices[v].state = ACTIVE
      voices[v].live  = true
    }
  }


  // Highest voice not used by the sequencer this block nor another held note
  spare(nv, playing) {
    for (let v = nv - 1; 0 <= v; v--)
      if (!playing[v] && !this.has(v)) return v
    return nv - 1
  }


  has(v) {
    for (const pv of this.notes.values()) if (pv == v) return true
    return false
  }
}
