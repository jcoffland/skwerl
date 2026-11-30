// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import mediaHolder from './mediaHolder.js'
import banks       from './banks.js'
import {nesBanks}    from '../engine/nesFile.js'
import {blankPreset} from '../algo/nesInst.js'


// An NES Instrument's banks and its files, for its face and its panel: a bank
// is one preset, inline.  Open replaces the bank on show with a preset, and
// several -- picked or dropped together, a `.skwerl-nes` of banks, a `.ftm`'s
// instruments -- go after the last bank instead, one step to undo;
// auditioned, a file's first plays.  Save writes the bank on show as a
// `.skwerl-nes` (see ui/mediaHolder.js).
//
// The host supplies `bag` and `at`, as banks.js asks.
export default {
  mixins:     [mediaHolder, banks],
  mediaKind:  'nes',
  // A bank and not the component: one instrument a file
  mediaType:  'NesInst',


  computed: {
    mediaUi()   {return {...this.ui, data: ['banks', this.onShow]}},
    mediaName() {return this.bank?.name || this.comp?.name || 'NES'},
  },


  methods: {
    newBank() {return blankPreset()},


    async mediaData(uri) {
      try {
        return (await nesBanks(uri))[0]

      } catch (e) {
        this.$root.message(`Could not read that instrument: ${e.message}`)
        return null
      }
    },


    // One preset replaces the bank on show; more are added after the last
    // (see banks.openBanks)
    onMediaDrop(uri, uris = [uri]) {return this.openBanks(uris)},


    onPickMedia(files) {
      this.browsing = null
      this.openBanks(files.map(f => f.uri))
    },


    // --- The banks dialog's (see components/BanksDialog.vue) ---------------
    // A bank drawn as the library draws a file of one preset
    bankView(b) {return {data: {type: 'nes', presets: [b]}}},
    banksComp(list) {return {type: 'NesInst', data: list}},


    async readBanks(uris) {
      try {
        return (await Promise.all(uris.map(nesBanks))).flat()

      } catch (e) {
        this.$root.message(`Could not read that instrument: ${e.message}`)
        return null
      }
    },
  },
}
