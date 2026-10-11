import registry, {parse} from '../engine/MediaRegistry.js'
import {readPresets, banksOf} from '../engine/pm6File.js'
import {relinkFields, bagPatch} from '../engine/relink.js'
import {initPreset}  from '../algo/SyxFile.js'
import banks, {plain} from './banks.js'


// A PM-6's banks, for a view of them: the bank it draws -- `drawn`, the bank
// on show unless the host says otherwise -- the presets of its file, read on
// the main thread, and again when the file is written, so a session's save
// shows on every face playing it (see components/Pm6Editor.vue), the preset it
// plays, and what a file opened does to the banks.  Switching, adding and
// deleting are every bank holder's (see banks.js).
//
// The host has a `bag` and `at`, the edit path to it.
export default {
  mixins: [banks],
  data() {return {presets: [initPreset()]}},


  computed: {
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


    // A file opened: one preset goes into the bank drawn; a file of several
    // -- a DX7 bank dump -- becomes the banks, one per preset, the first on
    // show.  One undoable step either way.
    async loadFile(uri, name) {
      const fields = relinkFields('pm6', uri, name)
      const banks  = await banksOf(uri, fields.name)

      if (banks.length == 1) {
        const {patch, inverse} = bagPatch(this.drawnBank,
          [...this.at, 'banks', this.drawn], {...fields, preset: 0})
        return this.banksEdit(patch, inverse, 'load preset')
      }

      this.hostEdit(
        [['set', [...this.at, 'banks'], banks],
          ['set', [...this.at, 'bank'], 0]],
        [['set', [...this.at, 'banks'], plain(this.bag.banks)],
          ['set', [...this.at, 'bank'], this.onShow]],
        'load presets')
    },


    // The bank on show onto another file, as it was: a session saved As
    pointAt(uri, desc, name) {
      const {patch, inverse} = bagPatch(this.bank,
        [...this.at, 'banks', this.onShow], relinkFields('pm6', uri, name))
      this.banksEdit(patch, inverse, desc)
    },
  },
}
