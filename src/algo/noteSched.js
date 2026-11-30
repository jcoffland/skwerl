// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {GATE, FREQ, VEL, PRES} from '../engine/note.js'

// Turning a pattern of notes into what the voices of a pool are doing.
//
// Two halves, and both are hard-won rather than obvious, which is why they live
// here rather than in the component that first needed them:
//
//   slotsFor   which VOICE each note is given, so the notes on one voice never
//              overlap and a lookup stays a binary search
//   emit       what a voice's note lane holds this sample -- the gate's rising
//              edge, the glide ramp, and the two things rolled per onset
//
// A Piano Roll and a Beat Seq drive them over their own patterns and their play
// modes; a Lanes lane drives them over the note and sequence clips on it,
// against a pool of its own (see docs/Lanes.md).  All get the same answer for
// the same notes, because it is the same code and not a second copy of it.
//
// Nothing here knows about clips, play heads, gates or the transport: it is
// given a position in beats and told to write one sample.

export const noteFreq = n => 440 * Math.pow(2, (n - 69) / 12)

const clamp01 = x => x < 0 ? 0 : 1 < x ? 1 : x


// What one voice is holding between samples.  A pattern's notes carry their own
// values; this is what SURVIVES from one sample to the next -- a glide in
// progress, and the two values rolled once per onset.
export const newHold = () => ({
  curT: null, freq: 0, vel: 0, pres: 0,
  gFrom: 0, gTo: 0, gTime: 0, gPos: 0, live: true, rvel: 0,
})


// A note per voice, laid out so no voice ever holds two at once.
//
// Where every voice is busy, the one with the widest room -- before this note
// and after whatever the wrap brings back, whichever of the two is tighter --
// takes it.  Negative room before it is a STEAL, which cuts the note it takes
// the voice from short, so a voice whose last note starts at this very instant
// is no candidate at all: there would be nothing left of it.  Where none of
// them is (a chord bigger than the voice count) the note that does not fit is
// the one dropped, rather than both being lost.
//
// `pitched` false is a SEQUENCE's events, which have no pitch: their freq lane
// rests at 0, and 0 Hz is not a pitch but the absence of one, which is what a
// drum reads it as (see engine/note.laneOr).  On one voice, an event starting
// inside another cuts it short -- the overlap is the later one's.
export function slotsFor(notes, len, maxVoices, pitched = true) {
  const slots    = []
  const voiceEnd = []
  const voiceOn  = []   // each voice's first onset: what the wrap brings back

  // A note with no pitch is not a note: `noteFreq` of one is NaN, and a NaN on
  // the freq lane is a NaN in the bus (see docs, the NaN trap)
  const list = (notes ?? [])
    .filter(n => 0 < n.dur && (!pitched || isFinite(n.note)))
    .slice()
    .sort((a, b) => a.t - b.t)

  for (const n of list) {
    const end = Math.min(n.t + n.dur, len)
    if (end <= n.t) continue

    let v = -1

    if (voiceEnd.length < maxVoices) {          // one not used yet
      v = voiceEnd.length
      voiceEnd.push(0)
      voiceOn.push(n.t)
      slots.push([])

    } else {
      let best = -Infinity

      for (let i = 0; i < voiceEnd.length; i++) {
        const prev = slots[i][slots[i].length - 1]
        if (prev.t == n.t) continue

        const room = Math.min(n.t - voiceEnd[i], len - end + voiceOn[i])

        if (best < room) {
          best = room
          v    = i
        }
      }

      if (v < 0) continue
    }

    // Keep each voice non-overlapping so lookup stays a binary search
    const slot = slots[v]
    if (slot.length && n.t < slot[slot.length - 1].end)
      slot[slot.length - 1].end = n.t

    slot.push({
      t:    n.t,
      end,
      freq:  pitched ? noteFreq(n.note) : 0,
      vel:   n.vel ?? 0.8,
      pres:  n.pres ?? 0,
      glide: (n.glide ?? 0) * n.dur,   // portamento time, in beats
      // Decided per PASS rather than stored: how likely this note is to sound
      // at all, and how far its velocity may wander from `vel`
      chance: n.chance ?? 1,
      range:  n.range ?? 0,
    })
    voiceEnd[v] = end
  }

  return slots
}


// The first note of a voice's that ends after `pos`.  Binary search, which the
// non-overlapping layout above is what makes possible: sorted by start, they
// are sorted by end too.
function nextAt(slot, pos) {
  let lo = 0, hi = slot.length

  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (slot[mid].end <= pos) lo = mid + 1
    else hi = mid
  }

  return lo
}


// The note a voice is on at `pos`, or null
export function activeAt(slot, pos) {
  const ev = slot[nextAt(slot, pos)]
  return ev && ev.t <= pos ? ev : null
}


// ...held in `k`, a voice's own {slot, ev, lo, hi}, with the stretch the answer
// holds over -- the note, or the gap to the next one -- so the search is made
// again only when the position leaves it, or the slots are laid out anew
function activeIn(k, slot, pos) {
  if (k.slot === slot && k.lo <= pos && pos < k.hi) return k.ev

  const i  = nextAt(slot, pos)
  const ev = slot[i]
  k.slot   = slot

  if (ev && ev.t <= pos) [k.ev, k.lo, k.hi] = [ev, ev.t, ev.end]
  else [k.ev, k.lo, k.hi] = [null, i ? slot[i - 1].end : -Infinity,
    ev ? ev.t : Infinity]

  return k.ev
}


// One voice, one sample.  `on` is what `activeAt` found, `hold` that voice's
// carried state, and `bps` how far a sample moves the glide along.
//
// Returns whether the voice is SOUNDING, which is what claims it from the pool
// -- a note that lost its chance roll holds the voice's lane at rest and does
// not claim it.
export function emit(out, v, s, on, hold, bps, rand) {
  // Onset-keyed rising edge: a voice's slots are non-overlapping with distinct
  // onsets, so `on.t` identifies the held note and survives an edit rebuilding
  // the slots (object identity would falsely retrigger).
  const trig = on && on.t !== hold.curT
  let sounding = false

  if (on) {
    if (trig) {                          // note start: arm any glide ramp
      if (0 < on.glide && 0 < hold.freq) {
        hold.gFrom = hold.freq
        hold.gTo   = on.freq
        hold.gTime = on.glide
        hold.gPos  = 0
      } else hold.gTime = 0
      hold.curT = on.t

      // Rolled HERE and nowhere else: once per onset, so the answer holds for
      // the note's whole length and a new pass over the same note asks again.
      // That is what makes a looping pattern vary.
      hold.live = 1 <= on.chance || rand.unit() < on.chance
      hold.rvel = on.range
        ? clamp01(on.vel + rand.bipolar() * on.range) : on.vel
    }

    if (0 < hold.gTime && hold.gPos < hold.gTime) {
      hold.freq  = hold.gFrom + (hold.gTo - hold.gFrom) * (hold.gPos / hold.gTime)
      hold.gPos += bps
    } else hold.freq = on.freq

    if (hold.live) {
      hold.vel  = hold.rvel
      hold.pres = on.pres
      sounding  = true
    }

  } else hold.curT = null                // gap: next hit re-arms glide

  // Drop the gate on the onset sample so adjacent notes retrigger the
  // downstream envelope (it attacks on a gate rising edge).  A note that lost
  // its roll never raises it at all.
  out[v][GATE][s] = on && hold.live && !trig ? 1 : 0
  out[v][FREQ][s] = hold.freq
  out[v][VEL][s]  = hold.vel
  out[v][PRES][s] = hold.pres

  return sounding
}


// ...what it writes for a voice in a gap, for the whole block at once: the
// same every sample until the next note
function emitGap(out, v, hold) {
  const o = out[v]

  o[GATE].fill(0)
  o[FREQ].fill(hold.freq)
  o[VEL].fill(hold.vel)
  o[PRES].fill(hold.pres)
}


// The voices of a note source playing slots laid out by `slotsFor`: what each
// is holding (see emit), its last lookup (activeIn), whether it has sat in a
// gap since the block began, and whether it sounded.  Every note source's --
// a note lane's, a Piano Roll's, a sequence's -- one loop for all of them (see
// engine/kinds/NoteKind.js, audio/PianoRoll.js, audio/BeatSeq.js).
//
// What a voice holds is carried from `was` where it is as wide, so a note
// sounding through an edit goes on rather than starting again.
export class NoteVoices {
  constructor(n, was) {
    const keep   = was?.hold.length == n
    this.hold    = keep ? was.hold : Array.from({length: n}, newHold)
    this.pass    = keep ? was.pass : -1     // see repass
    this.find    = Array.from({length: n},
      () => ({slot: null, ev: null, lo: 0, hi: 0}))
    this.quiet   = new Uint8Array(n)
    this.playing = new Uint8Array(n)
  }


  // A sequence's rule: each time round its loop is an ONSET on voice 0
  // whatever the event under the head, or an event filling the whole loop would
  // run straight on into itself and never retrigger, which a step pattern
  // always did.  `pass` counts the times round.
  repass(pass) {
    if (pass == this.pass) return
    this.pass = pass
    this.hold[0].curT = null
  }


  // A block's start, over the first `n`: a voice in a gap is written for the
  // whole block and passed by in `sample` until a note comes -- most voices,
  // most of the time, and a source's spare voices always.  Asked every sample,
  // it was most of what a note source cost (2026-10-08).
  begin(out, n) {
    this.playing.fill(0)

    for (let v = 0; v < n; v++)
      if ((this.quiet[v] = this.hold[v].curT === null))
        emitGap(out, v, this.hold[v])
  }


  // One sample of the first `n`, each voice reading its own slot list at `pos`
  // -- `slots` null where nothing is playing
  sample(out, s, n, slots, pos, bps, rand) {
    for (let v = 0; v < n; v++) {
      const slot = slots?.[v]
      const on   = slot ? activeIn(this.find[v], slot, pos) : null
      if (!on && this.quiet[v]) continue

      this.quiet[v] = 0
      if (emit(out, v, s, on, this.hold[v], bps, rand)) this.playing[v] = 1
    }
  }
}
