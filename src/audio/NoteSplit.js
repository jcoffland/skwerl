// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {NOTE, noteLanes} from '../engine/note.js'


// A note bundle out into its four lanes.  With `NoteJoin` this is the only way
// a lane is reached other than by a port declaring which one it takes (see
// engine/portTypes/note.js), and it is what a patch reaches for when it wants
// to PROCESS one -- a velocity curve, a transposition, a gate held open.
export default class NoteSplit {
  static get config() {
    return {
      inputs:  {note: {type: 'note'}},
      outputs: noteLanes(),
    }
  }


  process(inputs, outputs, ctx) {
    const note = inputs.note

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue
      for (let l = 0; l < NOTE.length; l++) outputs[NOTE[l]][vo].set(note[vo][l])
    }
  }
}
