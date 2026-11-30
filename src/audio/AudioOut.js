// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Sums its own voices into the bus and nothing else.  Headroom and the soft
// clip belong to the project and are applied once, after the whole graph has
// run -- see engine/outputStage.js for why they cannot live here.
//
// `hold` says that audio arriving here is audio leaving the engine, so a level
// on this input is worth reading as "that voice is still sounding".  The reading
// itself is the engine's: it has to be attributed to one note source, and past a
// mixer this input is the sum of several (see VoiceDomains.attribute).
export default class AudioOut {
  static get config() {
    return {
      sink:   true,
      hold:   true,

      inputs: {audio: {type: 'audio'}},

    }
  }


  process(inputs, outputs, ctx) {
    const audio = inputs.audio

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      for (let ch = 0; ch < _CHS_; ch++)
        for (let i = 0; i < _BLOCK_; i++)
          ctx.outputs[0][ch][i] += audio[vo][ch][i]
    }
  }
}
