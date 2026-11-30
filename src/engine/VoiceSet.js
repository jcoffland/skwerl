// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The voices of a component whose width came from `max` over its inputs rather
// than from one note source.  A mixer fed by a 3-voice part and a 4-voice part
// is 4 wide, and its voice 3 carries only the part that has one.
//
// A note source owns a VoicePool and everything a pool's width reaches shares
// that pool, so this is only for where two of them meet.  There is no lifecycle
// here: a voice is active when a contributing voice that feeds it is, which is
// re-derived once a block.
//
// Contributors one voice wide are excluded on purpose.  A mono signal reaches
// every voice (see voiceMap) but creates none -- letting an LFO's always-on
// voice 0 in would light up every voice of everything it modulates.


// A voice record with no note bundle: `gate`/`freq`/`vel` belong to a pool, and
// only a note source reads them.  Everything else reads `active`.
class SetVoice {
  constructor() {
    this.active = false
    this.isNew  = false
    this.count  = -1     // allocation order, for `current`
    this.srcs   = []     // the voices feeding this one, as of this block
  }


  // A component declaring itself still sounding -- an envelope in its release --
  // has to reach the voices that own the lifecycle, or its note would be cut
  // off.  Nothing here owns one, so the claim is passed straight through, the
  // way a stacked voice passes it to its parent.
  get live() {
    for (let i = 0; i < this.srcs.length; i++)
      if (this.srcs[i].live) return true
    return false
  }


  set live(v) {
    for (let i = 0; i < this.srcs.length; i++) this.srcs[i].live = v
  }
}


export default class VoiceSet {
  constructor(width) {
    this.nVoices   = width
    this.stack     = 1
    this.parent    = null
    this.lastVoice = 0
    this.from      = []     // {set, map} -- see VoicePool.voiceMap

    this.voices = new Array(width)
    for (let v = 0; v < width; v++) this.voices[v] = new SetVoice
  }


  // A pool reports the voice it most recently allocated; here that is whichever
  // contributing voice started last, in this set's own indices.
  get current() {return this.lastVoice}


  // Once a block, before the plan runs.  Sets are updated in width order so one
  // never reads another that has not been updated yet (see VoiceDomains).
  update() {
    const voices = this.voices
    const n      = voices.length

    for (let v = 0; v < n; v++) {
      const dst       = voices[v]
      dst.active      = false
      dst.isNew       = false
      dst.count       = -1
      dst.srcs.length = 0
    }

    // Nothing to derive from: a voice-divergent component that reached several
    // unrelated widths has no one lifecycle to follow, so it runs all of its
    // voices.  Its consumers derive from IT, so following them is circular.
    if (!this.from.length) {
      for (let v = 0; v < n; v++) voices[v].active = true
      return
    }

    for (let i = 0; i < this.from.length; i++) {
      const {set, map} = this.from[i]
      const src        = set.voices

      for (let v = 0; v < n; v++) {
        const sv = map ? map[v] : v
        if (sv < 0) continue

        const s = src[sv]
        if (!s.active) continue

        const dst  = voices[v]
        dst.active = true
        dst.srcs.push(s)
        if (s.isNew) dst.isNew = true

        const c = s.count ?? 0
        if (dst.count < c) dst.count = c
      }
    }

    let best = -1
    for (let v = 0; v < n; v++)
      if (voices[v].active && best < voices[v].count) {
        best = voices[v].count
        this.lastVoice = v
      }
  }
}
