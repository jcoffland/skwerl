// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {NOTE, NOTE_LANE, VEL} from '../note.js'
import {badRun, allocLanes}         from './util.js'


// Which lane another type takes from a note.  The DESTINATION says, because the
// type pair cannot: an envelope's `gate` wants the gate, a phase generator's
// `freq` wants the pitch, a level wants the velocity, and all three are the
// same conversion.  A port names its lane in its spec:
//
//   gate: {type: 'signal', note: 'gate'},
//
// With nothing declared it is `vel`, which is the answer for every port that is
// a CONTROL rather than part of a note: wiring a note into a knob modulates it
// by velocity, the one lane that is about the note rather than about the pitch.
// Anything else, split it.
const laneOf = cfg => NOTE_LANE[cfg?.note] ?? VEL


// gate, freq, vel and pres on one wire.  A port type and not an encoding:
// nothing is smuggled into a value's range, so no clamp and no arithmetic
// anywhere downstream can take a note's gate away (see docs/Note_Signal.md).
//
// Shaped exactly as audio is, with four lanes instead of two channels, so
// everything that reads a buffer's shape rather than its config -- the auto
// port's re-view, a Voice Stack passing its input along -- needed a lane count
// and not a new case.
export default {
  name:   'note',
  lanes:  NOTE.length,
  rank:   3,
  voiced: true,

  // No curve, no range and no modulation depth: a bundle is passed whole, which
  // is also what lets a same-type transfer alias rather than copy.
  scaled: false,
  alias:  true,

  // A note, or ONE lane of one.  A component that deals in a single lane keeps
  // that lane as its port rather than growing a bundle it would ignore -- an
  // envelope has a `gate` and nothing else -- so a note port has to take one of
  // those directly or an envelope could not start an instrument.
  //
  // Which lane a bare signal IS comes from the source port's own `note:` tag,
  // the mirror of how a destination names the lane it wants.  One source per
  // port, so wiring a single lane in takes the whole port and the other three
  // rest at 0 -- use `NoteJoin` to drive more than one.
  //
  // Only a port that SAYS which lane it is, so nothing is guessed: an audio
  // pair is not a lane, and a component holding a note NUMBER (see
  // audio/NoteConst.js) must not be mistaken for one holding a note.
  accepts: (t, srcCfg) => t == 'note' ||
    (NOTE_LANE[srcCfg?.note] != undefined &&
      (t == 'signal' || t == 'scalar')),

  alloc: (voices, alloc) => allocLanes(voices, alloc, NOTE.length),

  at: (buf, vo, l) => buf[vo][l],

  // A note reads the same on both channels: it has lanes, not a stereo field.
  readChan: (buf, sv, ch, cfg) => buf[sv][laneOf(cfg)],
  readOne:  (buf, sv, cfg)     => buf[sv][laneOf(cfg)][0],

  // A note port has no value to hold -- there is no single number a bundle
  // rests at -- so every lane rests at 0, which is no note.
  fill(eng, buf) {
    for (let vo = 0; vo < eng.voices.length; vo++) {
      if (!eng.voices[vo].active) continue
      for (let l = 0; l < NOTE.length; l++) buf[vo][l].fill(0)
    }
  },

  // Unreachable -- a base is a knob's position and a note port has no knob
  // (`knobPort` is false for one, and `connectBase` takes only a signal) -- but
  // defined, so a port that somehow acquires one rests rather than throws.
  copy(eng, buf) {this.fill(eng, buf)},

  // A single lane in fills that lane and rests the other three -- one source
  // per port, so the rest are unreachable until it is unwired.
  acc(eng, dst, src, srcT, cfg, map, srcVoices, base, srcCfg) {
    const one = srcT.name == 'note' ? -1 : NOTE_LANE[srcCfg.note]

    for (let vo = 0; vo < eng.voices.length; vo++) {
      if (!eng.voices[vo].active) continue
      const sv   = eng._srcVoice(vo, map, srcVoices)
      // A scalar lane has no block of its own, so it is filled rather than set
      const lane = 0 <= sv && 0 <= one ? srcT.readChan(src, sv, 0, srcCfg) : null

      for (let l = 0; l < NOTE.length; l++)
        if (sv < 0 || (0 <= one && l != one)) dst[vo][l].fill(0)
        else if (one < 0) dst[vo][l].set(src[sv][l])
        else if (lane)    dst[vo][l].set(lane)
        else              dst[vo][l].fill(srcT.readOne(src, sv, srcCfg))
    }
  },

  bad(buf, vo, n) {
    for (let l = 0; l < NOTE.length; l++)
      if (badRun(buf?.[vo]?.[l], n)) return true
    return false
  },
}
