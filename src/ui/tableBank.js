// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import banks from './banks.js'
import registry from '../engine/MediaRegistry.js'
import WaveTable, {defaultFrames, SIZE} from '../algo/WaveTable.js'
import {docFromSamples, docSamples} from '../engine/wtWave.js'
import {readItems, carryTable} from '../engine/wavetableFile.js'
import {RAW_SIZE} from '../engine/frameDoc.js'
import {copyOf} from '../engine/carry.js'


// The table a bank with no file plays, drawn once
let blank = null
const blankView = () => blank ??=
  {data: {type: 'table', ...WaveTable.preview(defaultFrames(), SIZE)}}


// A Wavetable's banks, for its face and its panel: a bank is a COPY of the
// table it plays -- a document's `{name, frames}`, `from` the library item it
// came from, or a .wav table's audio `{name, src: blob:<hash>}` (see
// engine/carry.js) -- and its banks file a `.skwerl-wt` set of them.
//
// The host supplies `bag` and `at`, as banks.js asks, and hears tables through
// tableAudition.js.
export default {
  mixins: [banks],


  computed: {bankRefs() {return true}},


  methods: {
    newBank() {return {src: null, name: 'default'}},

    // An audition put back before banks are added (see banks.openBanks)
    revertMedia() {this.revert()},


    // Bank `i` a copy of `uri`'s table, whole, as one step
    async loadTable(uri, i, desc = 'load wavetable') {
      const copy = await copyOf(uri)
      if (!copy) return this.$root.message('Could not read that table')

      const at = [...this.listAt, i]
      this.banksEdit([['set', at, copy]], [['set', at, this.banks[i]]], desc)
    },


    // --- The banks dialog's (see components/BanksDialog.vue) ---------------
    bankView(b) {
      return b.src ? {uri: b.src} : b.frames ? {data: {type: 'table',
        ...WaveTable.preview(docSamples(b), RAW_SIZE)}} : blankView()
    },


    async bankSize(b) {
      return b.src ? (await registry.item(b.src))?.size ?? 0
        : JSON.stringify(b).length
    },


    // A file's items as banks, each a copy of what it is (see carry.copyOf)
    async readBanks(uris) {
      try {
        return (await Promise.all(uris.map(async uri =>
          Promise.all((await readItems(uri)).map((_, k) => copyOf(uri, k))))))
          .flat().filter(Boolean)

      } catch (e) {
        this.$root.message(`Could not read that table: ${e.message}`)
        return null
      }
    },


    async banksComp(list, {carry} = {}) {
      const items = list.map(b => b.src ? {name: b.name, src: b.src}
        : b.frames ? {name: b.name, frames: b.frames}
        : {name: b.name, ...docFromSamples(defaultFrames(), SIZE)})

      return {type: 'WaveDoc', data: {items: carry
        ? await Promise.all(items.map(it => carryTable(it))) : items}}
    },
  },
}
