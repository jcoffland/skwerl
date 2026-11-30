// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import PitchShift from './PitchShift.js'
import PSOLA      from './PSOLA.js'
import STFTPitch  from './STFTPitch.js'


export const MODES = ['ola', 'psola', 'stft', 'pvdr']

export const MODE_LABELS = {
  ola: 'OLA', psola: 'PSOLA', stft: 'STFT', pvdr: 'PVDR',
}


// One pitch shifter over a channel pair, in whichever of the four kinds is
// asked for -- and only that kind is ever built.  The STFT pair carry 8192
// points of transform state per channel, so allocating all four up front made
// a component's memory the sum of the modes it was NOT using: Auto Tune
// carried twenty of them at five voices in order to run two.
//
// Built on first use and kept afterwards, because a mode is switched from a
// face while audio is running: rebuilding the engine that was already playing
// would splice its tail.
//
// `period` is the caller's tracked period, which only PSOLA's grain marks
// need, and 0 means unvoiced.  Detection stays OUTSIDE: what a shifter wants
// is one number, and who is entitled to work it out differs -- a pitch shift
// tracks its own voice, a harmonizer tracks once and shifts every voice from
// that one answer.
//
// `formant` is PSOLA's alone.  The OLA head resamples whole grains, so its
// envelope always follows the pitch; the STFT pair would need the spectral
// envelope divided out and re-applied, which is a different piece of work.  A
// face offering the knob has to say so (see the `mode` help).
export default class Shifter {
  constructor(ctx) {
    // Per channel and up front, though the engine that uses one may never be
    // built: a seed drawn lazily would depend on which modes had been played,
    // and two instances must not share a stream (see ctx.nextSeed).
    this.seeds   = new Array(_CHS_)
    this.engines = {}

    for (let ch = 0; ch < _CHS_; ch++) this.seeds[ch] = ctx.nextSeed()
  }


  channels(mode) {
    let chans = this.engines[mode]
    if (chans) return chans

    chans = this.engines[mode] = new Array(_CHS_)

    // `stft` names the front end and `ipl` the phase model behind it, which
    // is the one STFTPitch asks for -- the two vocabularies are not the same
    // and only `pvdr` is spelled alike in both
    for (let ch = 0; ch < _CHS_; ch++)
      chans[ch] = mode == 'ola' ? new PitchShift(4096, 2)
        : mode == 'psola' ? new PSOLA()
        : new STFTPitch(8192, 16, mode == 'pvdr' ? 'pvdr' : 'ipl',
          'zerophase', this.seeds[ch])

    return chans
  }


  // Everything built so far.  A mode that has never played has no state to
  // clear, and building it here just to clear it would cost the allocation
  // this class exists to avoid.
  reset() {
    for (const chans of Object.values(this.engines))
      for (const e of chans) e.reset()
  }


  process(audio, out, pitch, period, formant, mode) {
    const chans = this.channels(mode)

    for (let ch = 0; ch < _CHS_; ch++) {
      if (mode == 'psola')
        chans[ch].process(audio[ch], out[ch], pitch, period, formant)
      else if (mode == 'ola') chans[ch].process(audio[ch], out[ch], pitch)
      // The STFT pair re-plan once per hop, so a per-sample shift would be
      // read at whichever sample the hop landed on: the block's last value is
      // the one the next hop will act on either way
      else chans[ch].process(audio[ch], out[ch], pitch[_BLOCK_ - 1])
    }
  }
}


// The voicing hysteresis a continuous source wants: a brief dropout coasts on
// the last good period so the shift never flaps, and a real unpitched stretch
// passes 0 and flows through PSOLA's grid as identity.  Holding the period
// through that instead granulates consonants and breath at the last vocal
// note, which is what makes a mix squeal an octave up.
export class Coast {
  constructor(blocks = 8) {      // ~21ms of benefit of the doubt
    this.blocks = blocks
    this.reset()
  }


  reset() {
    this.held = 0
    this.left = 0
  }


  period(found) {
    if (found) {
      this.held = found
      this.left = this.blocks
    } else if (this.left) this.left--

    return this.left ? this.held : 0
  }
}
