import registry, {parse} from '../engine/MediaRegistry.js'
import {readPresets, banksOf} from '../engine/pm6File.js'
import {relinkFields, bagPatch} from '../engine/relink.js'
import {initPreset}  from '../algo/SyxFile.js'
import banks from './banks.js'
import {carry} from '../engine/carry.js'


// A PM-6's banks, for a view of them: the bank it draws -- `drawn`, the bank
// on show unless the host says otherwise -- the presets of its file, read on
// the main thread, and again when the file is written, so a session's save
// shows on every face playing it (see components/Pm6Editor.vue), the preset it
// plays, and what a file opened does to the banks.  Switching, adding and
// deleting are every bank holder's (see banks.js).
//
// A bank is a REFERENCE to a preset in a file, `{src, name, preset}`; its
// banks file is a `.skwerl-pm6` of the presets themselves, resolved (his call,
// 2026-11-01) -- so it Exports as a DX7 `.syx` too -- and opened, those come
// back as references to it.
//
// The host has a `bag` and `at`, the edit path to it.
export default {
  mixins: [banks],
  data() {return {presets: [initPreset()]}},


  computed: {
    mediaPlace() {return 'pm6'},
    drawn()     {return this.onShow},
    drawnBank() {return this.banks[this.drawn] ?? this.bank},
    preset()    {return this.presets[this.drawnBank.preset | 0] ??
      initPreset()},
    bankName()  {return this.drawnBank.name || 'INIT'},
  },


  watch: {
    'drawnBank.src': {immediate: true, handler() {this.readBank()}},
  },


  mounted() {
    this._offBank = registry.onChange((source, kind, path) => {
      const src = this.drawnBank.src
      if (src && parse(src).path == path && parse(src).kind == kind)
        this.readBank()
    })
  },


  unmounted() {this._offBank?.()},


  methods: {
    async readBank() {
      const src = this.drawnBank.src
      if (!src) return this.presets = [initPreset()]

      try {
        const presets = await readPresets(src)
        if (src == this.drawnBank.src) this.presets = presets
      } catch (e) {
        if (src == this.drawnBank.src) this.presets = []
      }
    },


    newBank() {return {src: null, name: 'INIT'}},


    // Files opened, picked or dropped together: one preset goes into the
    // bank drawn; more -- a DX7 bank dump, several files -- after the last
    // bank (see banks.openBanks).  One undoable step either way.
    loadFiles(uris, name) {
      return this.openBanks(uris, async () => {
        const {patch, inverse} = bagPatch(this.drawnBank,
          [...this.at, 'banks', this.drawn],
          {...relinkFields('pm6', await carry(uris[0]), name), preset: 0})
        this.banksEdit(patch, inverse, 'load preset')
      })
    },


    // An audition put back before banks are added (see banks.openBanks)
    revertMedia() {this.revert()},


    // --- The banks dialog's (see components/BanksDialog.vue) ---------------
    bankView(b) {
      return b.src ? {uri: b.src, index: b.preset | 0}
        : {data: {type: 'pm6', algorithm: initPreset().algorithm}}
    },


    async readBanks(uris) {
      try {
        return (await Promise.all(uris.map(uri => banksOf(uri)))).flat()

      } catch (e) {
        this.$root.message(`Could not read those presets: ${e.message}`)
        return null
      }
    },


    // The presets themselves, each file read once
    async banksComp(list) {
      const files   = new Map()
      const presets = await Promise.all(list.map(async b => {
        if (!b.src) return initPreset()
        if (!files.has(b.src)) files.set(b.src, readPresets(b.src))
        return (await files.get(b.src))[b.preset | 0] ?? initPreset()
      }))

      return {type: 'PM6Bank', data: {presets}}
    },


    // The bank on show onto another file, as it was: a session saved As
    async pointAt(uri, desc, name) {
      const {patch, inverse} = bagPatch(this.bank,
        [...this.at, 'banks', this.onShow],
        relinkFields('pm6', await carry(uri), name))
      this.banksEdit(patch, inverse, desc)
    },
  },
}
