// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import banks from '../../banks.js'
import registry from '../../../engine/MediaRegistry.js'
import {sampleItems, sampsFile, carrySamp} from '../../../engine/sampleFile.js'
import {isSamp} from '../../../engine/sampleDoc.js'


// A Sampler's or a Convolution Reverb's banks, for the face that opens their
// files and the panel that lists them: a bank is a sample bag -- a reference
// to audio, or a document over it -- and its banks file a `.skwerl-samp` set
// of them, or, carried, of the audio they refer to (see engine/sampleFile.js).
//
// The host supplies `bag` and `at`, as banks.js asks.
export default {
  mixins: [banks],


  computed: {bankRefs() {return true}},


  methods: {
    newBank() {return {src: null, name: null}},

    // An audition put back before banks are added (see banks.openBanks)
    revertMedia() {this.revert?.()},


    // --- The banks dialog's (see components/BanksDialog.vue) ---------------
    bankView(b) {return {uri: b.src ?? undefined}},


    async bankSize(b) {
      return b.src ? (await registry.item(b.src))?.size ?? 0 : 0
    },


    async readBanks(uris) {
      try {
        return (await Promise.all(uris.map(uri => sampleItems(uri)))).flat()

      } catch (e) {
        this.$root.message(`Could not read that sample: ${e.message}`)
        return null
      }
    },


    // A bank with nothing loaded has nothing to write
    async banksComp(list, {carry} = {}) {
      const items = list.filter(b => b.src)
        .map(b => isSamp(b) ? b : {name: b.name, src: b.src})

      return {type: 'SampleDoc', data: sampsFile(carry
        ? await Promise.all(items.map(it => carrySamp(it))) : items)}
    },
  },
}
