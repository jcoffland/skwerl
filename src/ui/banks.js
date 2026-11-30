// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A plain copy, for an edit to carry: a value read off reactive state is a
// Proxy, which the worker cannot be sent
export const plain = v => v && JSON.parse(JSON.stringify(v))


// A component's banks, for a view of them: which is on show, and the edits a
// view makes to them -- switch, add, duplicate, delete, delete them all --
// each one undoable step.  Which is on show is what plays where nothing is wired to `bank`.
//
// The host has a `bag` and `at`, the edit path to it, and `newBank()`, what an
// added bank holds.  `bankKeys` names the list and the index in the bag where
// they are not `banks` and `bank` -- a Piano Roll's are its patterns and the
// one on show -- and `banksEdit` is where the edits go, where the host has an
// edit of its own (see ui/kinds/note/NoteEditor.vue).
//
// A bag that has no list yet -- placed before its class had banks -- shows the
// one bank `banks` stands in for, which the first edit makes real.
//
// `managing` is whether the banks dialog is up (see components/BanksDialog.vue)
// -- which asks the host for an adapter as well: `bankView(bank)`,
// `readBanks(uris)`, `banksComp(list, {carry})`, and for a holder of
// references `bankRefs` and `bankSize(bank)` (see ui/nesBank.js,
// ui/xferBank.js).
export default {
  data() {return {managing: false}},


  computed: {
    bankKeys() {return ['banks', 'bank']},
    listAt()   {return [...this.at, this.bankKeys[0]]},
    shownAt()  {return [...this.at, this.bankKeys[1]]},

    banks() {
      const list = this.bag?.[this.bankKeys[0]]
      return list?.length ? list : [this.newBank()]
    },

    onShow() {return Math.min(this.banks.length - 1,
      Math.max(0, this.bag?.[this.bankKeys[1]] | 0))},
    bank()   {return this.banks[this.onShow]},
  },


  methods: {
    // An edit to the banks, and its reverse, on a bag that may have none
    banksEdit(patch, inverse, desc) {
      if (!this.bag?.[this.bankKeys[0]]) {
        patch   = [['set', this.listAt, [this.newBank()]], ...patch]
        inverse = [...inverse, ['set', this.listAt, undefined]]
      }

      this.hostEdit(patch, inverse, desc)
    },


    setBank(i) {
      i = Math.max(0, Math.min(i, this.banks.length - 1))
      if (i == this.onShow) return

      this.banksEdit([['set', this.shownAt, i]],
        [['set', this.shownAt, this.onShow]], 'switch bank')
    },


    // A new bank after the last, on show: a blank one, or a copy of the one on
    // show
    addBank(copy) {
      const i = this.banks.length
      const b = copy ? plain(this.bank) : this.newBank()

      this.banksEdit(
        [['ins', [...this.listAt, i], b], ['set', this.shownAt, i]],
        [['set', this.shownAt, this.onShow], ['del', [...this.listAt, i]]],
        copy ? 'duplicate bank' : 'add bank')
    },


    // `list` after the last bank, the first of them on show where `show` says.
    // Where `fill` says and all there is is one blank bank, they take its
    // place: what is loaded into a component that holds nothing yet.  Where
    // they went.
    insertBanks(list, desc, {show, fill} = {}) {
      const at    = i => [...this.listAt, i]
      const blank = fill && this.banks.length == 1 &&
        JSON.stringify(this.bank) == JSON.stringify(this.newBank())
      const from  = blank ? 0 : this.banks.length

      const patch   = list.map((b, i) => ['ins', at(from + i), b])
      const inverse = list.map((_, i) => ['del', at(from + i)]).reverse()
      if (blank) {
        patch.unshift(['del', at(0)])
        inverse.push(['ins', at(0), plain(this.bank)])
      }
      if (show) {
        patch.push(['set', this.shownAt, from])
        inverse.unshift(['set', this.shownAt, this.onShow])
      }

      this.banksEdit(patch, inverse, desc)
      return from
    },


    // Files opened, picked or dropped together: one bank's worth goes the
    // host's own way, `one`, where it has one, and otherwise replaces the bank
    // on show; several go after the last, the first of them on show, taking
    // the place of a lone blank one.  What a file's banks are is `readBanks`.
    async openBanks(uris, one) {
      const list = await this.readBanks(uris)
      if (!list?.length) return

      // The bank on show takes the one, which supersedes an audition in it;
      // otherwise it is put back as it was before more are added
      if (list.length == 1 && one) return one()
      if (list.length == 1) {
        const at = [...this.listAt, this.onShow]
        this.auditioning = null
        return this.banksEdit([['set', at, list[0]]],
          [['set', at, plain(this.bank)]], 'open bank')
      }

      this.revertMedia?.()
      this.insertBanks(list, `open ${list.length} banks`,
        {show: true, fill: true})
    },


    // The one on show, gone.  The last one left is put back as a new one
    // instead: there is always a bank.
    delBank() {
      this.deleteBanks([this.onShow],
        this.banks.length < 2 ? 'reset bank' : 'delete bank')
    },


    // Those at `idx`, ascending.  The one on show stays on show, or the next
    // after it does; all of them gone leaves a new one.
    deleteBanks(idx, desc) {
      const at = i => [...this.listAt, i]
      const n  = this.banks.length

      if (idx.length == n) return this.banksEdit(
        [['set', this.listAt, [this.newBank()]], ['set', this.shownAt, 0]],
        [['set', this.listAt, plain(this.banks)],
          ['set', this.shownAt, this.onShow]], desc)

      const gone = new Set(idx)
      const left = [...this.banks.keys()].filter(i => !gone.has(i))
      const next = left.findIndex(i => this.onShow <= i)

      this.banksEdit(
        [...idx.toReversed().map(i => ['del', at(i)]),
          ['set', this.shownAt, next < 0 ? left.length - 1 : next]],
        [...idx.map(i => ['ins', at(i), plain(this.banks[i])]),
          ['set', this.shownAt, this.onShow]], desc)
    },


    // Every one, after asking, and a new one in their place
    async clearBanks() {
      const n = this.banks.length
      if (!await this.$root.confirm({title: 'Delete every bank?',
        message: `All ${n} bank${n == 1 ? '' : 's'} will be deleted, and one ` +
          'new one left in their place.', label: 'Delete'})) return

      this.deleteBanks([...this.banks.keys()], 'delete every bank')
    },


    // In a new order, `order` holding each one's old index; the one on show
    // goes with it
    orderBanks(order, desc = 'reorder banks') {
      this.banksEdit(
        [['set', this.listAt, order.map(i => plain(this.banks[i]))],
          ['set', this.shownAt, order.indexOf(this.onShow)]],
        [['set', this.listAt, plain(this.banks)],
          ['set', this.shownAt, this.onShow]], desc)
    },


    renameBank(i, name, desc = 'rename bank') {
      const at  = [...this.listAt, i, 'name']
      const was = this.banks[i]?.name ?? null
      name = name?.trim() || null
      if (name != was) this.banksEdit([['set', at, name]], [['set', at, was]],
        desc)
    },
  },
}
