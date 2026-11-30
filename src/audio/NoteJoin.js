// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {NOTE, noteLanes} from '../engine/note.js'


// Four lanes in, one note bundle out -- the only way a note is BUILT from
// signals, which is why nothing else converts into the type (see
// engine/portTypes/note.js).  An unwired lane rests at 0, so joining a gate and
// a freq alone gives a note at velocity 0, and `vel` is worth wiring.
export default class NoteJoin {
  static get config() {
    return {
      inputs:  noteLanes(),
      outputs: {note: {type: 'note'}},
    }
  }


  process(inputs, outputs, ctx) {
    const note = outputs.note

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue
      for (let l = 0; l < NOTE.length; l++) note[vo][l].set(inputs[NOTE[l]][vo])
    }
  }
}
