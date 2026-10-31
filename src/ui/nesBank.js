import mediaHolder from './mediaHolder.js'
import banks, {plain} from './banks.js'
import {nesBanks}    from '../engine/nesFile.js'
import {blankPreset} from '../algo/nesInst.js'


// An NES Instrument's banks and its files, for its face and its panel: a bank
// is one preset, inline.  Open replaces the bank on show with a preset, and
// several -- picked or dropped together, a `.skwerl-nes` of banks, a `.ftm`'s
// instruments -- go after the last bank instead, one step to undo;
// auditioned, a file's first plays.  Save writes the bank on show, as a
// `.skwerl-nes` or a FamiTracker `.fti`, or every bank as one `.skwerl-nes`
// (see ui/mediaHolder.js).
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


    // The bank on show, and every bank for a save of them all
    mediaComp() {
      return {...mediaHolder.methods.mediaComp.call(this),
        banks: plain(this.banks)}
    },


    async mediaData(uri) {
      try {
        return (await nesBanks(uri))[0]

      } catch (e) {
        this.$root.message(`Could not read that instrument: ${e.message}`)
        return null
      }
    },


    onMediaDrop(uri, uris = [uri]) {return this.loadAll(uris)},


    onPickMedia(files) {
      this.browsing = null
      this.loadAll(files.map(f => f.uri))
    },


    // One preset replaces the bank on show; more are added after the last,
    // the first of them on show.  Where all there is is a blank bank, they
    // take its place.
    async loadAll(uris) {
      const list = []
      try {
        for (const uri of uris) list.push(...await nesBanks(uri))
      } catch (e) {
        return this.$root.message(`Could not read that instrument: ${e.message}`)
      }

      const at = i => [...this.listAt, i]
      this.auditioning = null

      if (list.length == 1)
        return this.banksEdit([['set', at(this.onShow), list[0]]],
          [['set', at(this.onShow), plain(this.bank)]], 'load instrument')

      const blank = this.banks.length == 1 &&
        JSON.stringify(this.bank) == JSON.stringify(this.newBank())
      const from  = blank ? 0 : this.banks.length

      const patch   = list.map((b, i) => ['ins', at(from + i), b])
      const inverse = list.map((_, i) => ['del', at(from + i)]).reverse()
      if (blank) {
        patch.unshift(['del', at(0)])
        inverse.push(['ins', at(0), plain(this.bank)])
      }

      this.banksEdit([...patch, ['set', this.shownAt, from]],
        [['set', this.shownAt, this.onShow], ...inverse],
        `load ${list.length} instruments`)
    },
  },
}
