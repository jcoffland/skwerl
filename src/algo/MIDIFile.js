// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Minimal Standard MIDI File reader/writer.  Times are in beats
// (ticks / division).  Handles formats 0/1, note on/off, and running status;
// skips meta / sysex / other channel messages.  SMPTE division unsupported.
import {velFromMIDI, velToMIDI} from '../engine/note.js'

const PPQ = 480


function parse(buffer) {
  const dv = new DataView(buffer)
  let p = 0

  const u8  = () => dv.getUint8(p++)
  const u16 = () => {const v = dv.getUint16(p); p += 2; return v}
  const u32 = () => {const v = dv.getUint32(p); p += 4; return v}
  const str = n => {let s = ''; while (n--) s += String.fromCharCode(u8()); return s}

  const vlq = () => {
    let v = 0
    let b
    do {b = u8(); v = (v << 7) | (b & 0x7f)} while (b & 0x80)
    return v
  }

  if (str(4) != 'MThd') throw 'Not a MIDI file'
  u32()
  u16()                                    // format (0/1)
  const ntrks = u16()
  const div   = u16()
  const ppq   = div & 0x8000 ? PPQ : div   // SMPTE not supported

  const tracks = []
  for (let t = 0; t < ntrks && p < dv.byteLength; t++) {
    if (str(4) != 'MTrk') break
    const len = u32()
    const end = Math.min(p + len, dv.byteLength)
    let tick   = 0
    let status = 0
    const on    = {}
    const notes = []

    while (p < end) {
      tick += vlq()
      let b = u8()
      if (b < 0x80) {p--; b = status}      // running status
      else status = b
      const cmd = b & 0xf0

      if (cmd == 0x90 || cmd == 0x80) {
        const note = u8()
        const vel  = u8()
        // A pitch can be sounding more than once at a time -- an overlapping
        // repeat, or two parts sharing a channel -- so what is held queues per
        // pitch and an off closes the OLDEST.  One slot per pitch let the
        // second on overwrite the first, which lost a note and mistimed the
        // one it kept.
        if (cmd == 0x90 && 0 < vel) (on[note] ??= []).push({tick, vel})
        else {
          const o = on[note]?.shift()
          if (o) notes.push({t: o.tick / ppq, dur: (tick - o.tick) / ppq,
            note, vel: velFromMIDI(o.vel)})
        }

      } else if (cmd == 0xa0 || cmd == 0xb0 || cmd == 0xe0) {u8(); u8()}
      else if (cmd == 0xc0 || cmd == 0xd0) u8()
      else if (b == 0xff) {u8(); const n = vlq(); p += n}       // meta
      else if (b == 0xf0 || b == 0xf7) {const n = vlq(); p += n}  // sysex
    }

    // Anything still sounding never got its off -- a truncated or badly
    // written file.  Held to the end of the track rather than lost.
    for (const [note, held] of Object.entries(on))
      for (const o of held)
        notes.push({t: o.tick / ppq, dur: (tick - o.tick) / ppq,
          note: +note, vel: velFromMIDI(o.vel)})

    p = end
    tracks.push({notes})
  }

  return {ppq, tracks: tracks.filter(t => t.notes.length)}
}


function write(banks, channel = 0) {
  const out  = []
  const ch   = channel & 0x0f
  const byte = b => out.push(b & 0xff)
  const u16  = n => {byte(n >> 8); byte(n)}
  const u32  = n => {byte(n >> 24); byte(n >> 16); byte(n >> 8); byte(n)}
  const str  = s => {for (const c of s) byte(c.charCodeAt(0))}

  const vlq = (arr, n) => {
    const stack = [n & 0x7f]
    n = Math.floor(n / 128)
    while (0 < n) {stack.unshift((n & 0x7f) | 0x80); n = Math.floor(n / 128)}
    for (const b of stack) arr.push(b)
  }

  str('MThd')
  u32(6)
  u16(1)                                   // format 1 (multi-track)
  u16(banks.length || 1)
  u16(PPQ)

  banks.forEach((bank, bi) => {
    const events = []

    // 120 BPM tempo in the first track (500000 us/quarter)
    if (!bi) events.push({tick: 0, ord: 0, data: [0xff, 0x51, 0x03, 0x07, 0xa1, 0x20]})

    for (const n of bank.notes) {
      // A pitch outside the MIDI range names no note, so it is dropped rather
      // than masked into a wrong one (MIDI Out drops it for the same reason)
      const note = Math.round(n.note)
      if (!(0 <= note && note <= 127)) continue

      // At least 1: a note-on with velocity 0 reads back as a note-off
      const vel = Math.max(1, velToMIDI(n.vel ?? 0.8))
      events.push({tick: Math.round(n.t * PPQ),           ord: 2,
        data: [0x90 | ch, note, vel]})
      events.push({tick: Math.round((n.t + n.dur) * PPQ), ord: 1,
        data: [0x80 | ch, note, 0]})
    }

    // Sort by time; at a tie, offs (ord 1) before ons (ord 2)
    events.sort((a, b) => a.tick - b.tick || a.ord - b.ord)

    const trk = []
    let last = 0
    for (const e of events) {
      vlq(trk, e.tick - last)
      for (const b of e.data) trk.push(b)
      last = e.tick
    }
    vlq(trk, 0)
    trk.push(0xff, 0x2f, 0x00)             // end of track

    str('MTrk')
    u32(trk.length)
    for (const b of trk) byte(b)
  })

  return new Uint8Array(out)
}


export default {parse, write}
