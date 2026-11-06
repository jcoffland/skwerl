import banks from './banks.js'
import registry from '../engine/MediaRegistry.js'
import WaveTable, {defaultFrames, SIZE} from '../algo/WaveTable.js'
import {docFromSamples} from '../engine/wtWave.js'
import {readItems, carryTable} from '../engine/wavetableFile.js'
import {carry} from '../engine/carry.js'


// The table a bank with no file plays, drawn once
let blank = null
const blankView = () => blank ??=
  {data: {type: 'table', ...WaveTable.preview(defaultFrames(), SIZE)}}


// A Wavetable's banks, for its face and its panel: a bank is a REFERENCE --
// `{src, name}`, and `item` where it is one of a set's (see
// engine/wavetableFile.js) -- and its banks file a `.skwerl-wt` set of them,
// or, carried, of what they refer to.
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


    // --- The banks dialog's (see components/BanksDialog.vue) ---------------
    bankView(b) {return b.src ? {uri: b.src, index: b.item | 0} : blankView()},


    async bankSize(b) {
      return b.src ? (await registry.item(b.src))?.size ?? 0 : 0
    },


    // A file's items as banks: a reference as it is, anything else by where
    // it is in the file
    // ...each file carried first, so what its items refer to is the copy's
    // (see engine/carry.js)
    async readBanks(uris) {
      try {
        return (await Promise.all(uris.map(async uri => {
          const src = await carry(uri)
          return (await readItems(src)).map((it, k) => it.src
            ? {src: it.src, name: it.name, ...(0 < it.item ? {item: it.item} : {})}
            : {src, name: it.name, ...(k ? {item: k} : {})})
        }))).flat()

      } catch (e) {
        this.$root.message(`Could not read that table: ${e.message}`)
        return null
      }
    },


    async banksComp(list, {carry} = {}) {
      const items = list.map(b => b.src
        ? {name: b.name, src: b.src, item: b.item}
        : {name: b.name, ...docFromSamples(defaultFrames(), SIZE)})

      return {type: 'WaveDoc', data: {items: carry
        ? await Promise.all(items.map(it => carryTable(it))) : items}}
    },
  },
}
