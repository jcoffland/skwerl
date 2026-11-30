// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import VoicePool from './VoicePool.js'


// The default voices: one pool, one voice wide, where everything that no note
// source reaches runs.  Live notes do not come here -- a MIDI In owns its own
// pool now (see VoiceDomains) and AudioGraph routes notes to it by channel.
//
// One voice wide is where most of a patch's memory comes back: a component sizes
// its per-voice state from `ctx.voices.length`, and a Delay is 4 MiB of delay
// line per voice.  It is safe to be this narrow only because a component is
// rebuilt when analysis moves it somewhere wider (AudioComponent.resize).
export default class VoiceManager {
  constructor(ctx) {
    this.ctx  = ctx
    this.mono = new VoicePool(ctx, {size: 1, limit: 1, keep: true})

    ctx.mono      = this.mono
    ctx.voices    = this.mono.voices
    ctx.lastVoice = 0
  }


  reset() {this.mono.reset()}
}
