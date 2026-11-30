// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import banks from './banks.js'
import {blankFrame} from '../engine/frameDoc.js'
import {readWavetable, tableDoc} from '../engine/wavetableFile.js'
import {itemPreview} from '../engine/mediaPreview.js'


// A Harmonic Distortion's banks, for the view that opens its files and the
// panel that lists them: a bank is a frame document, inline, and its banks
// file a `.skwerl-wt` set of documents (see engine/wavetableFile.js).  Either
// format opens: a `.wav` table's frames come in as `raw` ones.
//
// The host supplies `bag` and `at`, as banks.js asks.
export default {
  mixins: [banks],


  methods: {
    newBank() {return {name: null, frames: [blankFrame()], frame: 0}},


    // --- The banks dialog's (see components/BanksDialog.vue) ---------------
    bankView(b) {return {data: itemPreview(b)}},


    banksComp(list) {
      return {type: 'WaveDoc',
        data: {items: list.map(b => ({name: b.name, frames: b.frames}))}}
    },


    async readBanks(uris) {
      try {
        return (await Promise.all(uris.map(uri => readWavetable(uri)))).flat()
          .map(it => ({name: it.name, frames: tableDoc(it).frames, frame: 0}))

      } catch (e) {
        this.$root.message(`Could not read that table: ${e.message}`)
        return null
      }
    },
  },
}
