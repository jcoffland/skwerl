// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {banksOf}     from '../engine/pm6File.js'
import {initPreset}  from '../algo/SyxFile.js'
import banks from './banks.js'
import {copyOf} from '../engine/carry.js'


// A PM-6's banks, for a view of them: the bank it draws -- `drawn`, the bank
// on show unless the host says otherwise -- the preset it is, and what a file
// opened does to the banks.  Switching, adding and deleting are every bank
// holder's (see banks.js).
//
// A bank IS a preset, the project's own copy of it, `from` the library item it
// came from (see engine/carry.js); its banks file is a `.skwerl-pm6` of the
// presets -- so it Exports as a DX7 `.syx` too -- and opened, those come back
// as copies.
//
// The host has a `bag` and `at`, the edit path to it.
export default {
  mixins: [banks],


  computed: {
    mediaPlace() {return 'pm6'},
    drawn()     {return this.onShow},
    drawnBank() {return this.banks[this.drawn] ?? this.bank},
    preset()    {return this.drawnBank?.ops ? this.drawnBank : initPreset()},
    bankName()  {return this.drawnBank.name || 'INIT'},
  },


  methods: {
    newBank() {return {...initPreset(), name: 'INIT'}},


    // Files opened, picked or dropped together: one preset goes into the
    // bank drawn; more -- a DX7 bank dump, several files -- after the last
    // bank (see banks.openBanks).  One undoable step either way.
    loadFiles(uris) {
      return this.openBanks(uris, async () => {
        const copy = await copyOf(uris[0])
        if (copy) this.putBank(copy, 'load preset')
      })
    },


    // The bank drawn replaced, whole
    putBank(bank, desc) {
      const at = [...this.at, 'banks', this.drawn]
      this.banksEdit([['set', at, bank]], [['set', at, this.drawnBank]], desc)
    },


    // An audition put back before banks are added (see banks.openBanks)
    revertMedia() {this.revert()},


    // A preset heard from the browser before it is picked, as the bank drawn:
    // worker only, so it leaves nothing (see tableAudition.js)
    async onAudition(file) {
      const token = ++this.token
      const copy  = await copyOf(file.uri).catch(() => null)
      if (!copy || token != this.token) return

      this.hearBank(copy)
      this.auditioning = true
    },


    // ...and the bank as it is, back
    revert() {
      this.endAudition()
      if (!this.auditioning) return
      this.auditioning = false
      this.hearBank(this.drawnBank)
    },


    hearBank(bank) {
      const {id, port} = this.auditionAt
      this.$root.engine?.previewEdit(id, [['set',
        [...this.at, 'banks', this.drawn], JSON.parse(JSON.stringify(bank))]],
        port)
    },


    // --- The banks dialog's (see components/BanksDialog.vue) ---------------
    bankView(b) {
      return {data: {type: 'pm6', algorithm: (b?.ops ? b : initPreset())
        .algorithm}}
    },


    async readBanks(uris) {
      try {
        return (await Promise.all(uris.map(uri => banksOf(uri)))).flat()

      } catch (e) {
        this.$root.message(`Could not read those presets: ${e.message}`)
        return null
      }
    },


    // The presets themselves, without where each came from
    banksComp(list) {
      return {type: 'PM6Bank', data: {presets: list.map(({from, ...p}) =>
        p.ops ? p : initPreset())}}
    },
  },
}
