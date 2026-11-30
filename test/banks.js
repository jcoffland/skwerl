// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A component's banks as ui/banks.js edits them: what each edit leaves, and
// that its inverse puts back what was -- the banks dialog's edits are these
// (see components/BanksDialog.vue).
//
//   test/build.sh && node test/banks.js
import {join}        from 'path'
import {WORK}        from './lib/harness.js'
import {check, same, done} from './lib/check.js'

const banks = (await import(join(WORK, 'ui/banks.js'))).default
const Patch = (await import(join(WORK, 'engine/Patch.js'))).default


// A host as Vue would make it: the mixin's computeds as getters over `config`,
// its methods bound, and every edit applied to the config
function host(list, bank = 0) {
  const h = {
    config: {data: {banks: list.map(name => ({name})), bank}},
    at: ['data'],
    get bag() {return this.config.data},
    newBank() {return {name: null}},
    hostEdit(patch, inverse) {
      this.was = JSON.parse(JSON.stringify(this.config))
      this.inverse = inverse
      Patch.apply(this.config, patch)
    },
    $root: {confirm: async () => true},
  }
  for (const [k, f] of Object.entries(banks.computed))
    Object.defineProperty(h, k, {get: f.bind(h)})
  for (const [k, f] of Object.entries(banks.methods)) h[k] = f.bind(h)
  return h
}

const names = h => h.config.data.banks.map(b => b.name)

// The edit's inverse, applied, is where it started
function undoes(label, h) {
  const now = JSON.parse(JSON.stringify(h.config))
  Patch.apply(h.config, h.inverse)
  same(`${label}: undone`, h.config, h.was)
  h.config = now
}


let h = host(['a', 'b', 'c', 'd'], 2)
h.deleteBanks([1, 2], 'x')
same('delete: the rest', names(h), ['a', 'd'])
same('delete: the next after the one on show', h.config.data.bank, 1)
undoes('delete', h)

h = host(['a', 'b', 'c'], 2)
h.deleteBanks([1, 2], 'x')
same('delete the tail: the last left on show', h.config.data.bank, 0)

h = host(['a', 'b'], 1)
h.deleteBanks([0, 1], 'x')
same('delete all: one blank left', h.config.data, {banks: [{name: null}],
  bank: 0})
undoes('delete all', h)

h = host(['a'])
h.delBank()
same('the last bank: reset', names(h), [null])

h = host(['a', 'b'], 1)
check('insert: where they went', h.insertBanks([{name: 'x'}, {name: 'y'}],
  'x') == 2)
same('insert: after the last', names(h), ['a', 'b', 'x', 'y'])
same('insert: the one on show kept', h.config.data.bank, 1)
undoes('insert', h)

h = host([null])
h.insertBanks([{name: 'x'}, {name: 'y'}], 'x', {show: true, fill: true})
same('fill: a lone blank taken', names(h), ['x', 'y'])
same('fill: the first on show', h.config.data.bank, 0)
undoes('fill', h)

h = host([null])
h.insertBanks([{name: null}], 'x')
same('no fill: a blank added to a blank', names(h), [null, null])

h = host(['a', 'b', 'c'], 0)
h.orderBanks([1, 2, 0])
same('reorder', names(h), ['b', 'c', 'a'])
same('reorder: the one on show follows', h.config.data.bank, 2)
undoes('reorder', h)

h = host(['a', 'b'])
h.renameBank(1, '  z ')
same('rename: trimmed', names(h), ['a', 'z'])
undoes('rename', h)

// A bag placed before its class had banks: the first edit makes the list
h = host([])
delete h.config.data.banks
h.insertBanks([{name: 'x'}], 'x')
same('no list: made', names(h), [null, 'x'])
undoes('no list', h)

done('banks')
