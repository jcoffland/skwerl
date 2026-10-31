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
export default {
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


    // The one on show, gone.  The last one left is put back as a new one
    // instead: there is always a bank.
    delBank() {
      const i = this.onShow

      if (this.banks.length < 2)
        return this.banksEdit([['set', [...this.listAt, 0], this.newBank()]],
          [['set', [...this.listAt, 0], plain(this.bank)]], 'reset bank')

      this.banksEdit(
        [['del', [...this.listAt, i]],
          ['set', this.shownAt, Math.min(i, this.banks.length - 2)]],
        [['ins', [...this.listAt, i], plain(this.bank)],
          ['set', this.shownAt, i]],
        'delete bank')
    },


    // Every one, after asking, and a new one in their place
    async clearBanks() {
      const n = this.banks.length
      if (!await this.$root.confirm({title: 'Delete every bank?',
        message: `All ${n} bank${n == 1 ? '' : 's'} will be deleted, and one ` +
          'new one left in their place.', label: 'Delete'})) return

      this.banksEdit(
        [['set', this.listAt, [this.newBank()]], ['set', this.shownAt, 0]],
        [['set', this.listAt, plain(this.banks)],
          ['set', this.shownAt, this.onShow]], 'delete every bank')
    },
  },
}
