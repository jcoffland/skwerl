<script>
import Pm6Preset    from '../ui/Pm6Preset.vue'
import PanelSteps   from '../ui/PanelSteps.vue'
import MediaGallery from './MediaGallery.vue'
import editorKeys   from '../ui/editorKeys.js'
import panel        from './panelState.js'
import {saveMediaTo} from '../engine/mediaSave.js'
import {parse, stemName} from '../engine/MediaRegistry.js'
import {readPresets} from '../engine/pm6File.js'
import {forgetComp} from '../engine/MediaResolve.js'
import {initPreset} from '../algo/SyxFile.js'

const clone = v => JSON.parse(JSON.stringify(v))


// A SESSION on the preset a PM-6's bank on show plays, opened by its panel's
// pencil, as a Wavetable's table is edited (see WaveDocEditor.vue,
// docs/PM6.md).  The file is loaded into the session and edited here, under
// an undo of its own, and every change is heard on the component as it is
// made -- the preset sent as `_presets`, which the project never holds.  Save
// writes the file, which every PM-6 playing it then hears (see
// MediaResolve.forgetUri); `saved` says where it went, so the bank can be
// pointed at a new one.
//
// What is edited is the preset the bank on show plays, in that bank's file:
// the file is loaded whole, and saved whole, since a DX7 bank dump holds 32.
// Which bank is on show is the panel's, and stays put while this is open.
export default {
  name:       'Pm6Editor',
  components: {Pm6Preset, PanelSteps, MediaGallery},
  mixins:     [editorKeys],
  emits:      ['msg', 'saved', 'done'],

  props: {
    bank:     {type: Object, required: true},   // the bank on show
    audition: {type: Object, required: true},   // {id, port}: heard there
  },


  data() {
    return {
      presets: [initPreset()],
      undos:   [],
      redos:   [],
      dirty:   false,
      busy:    '',
      error:   null,
      saving:  false,
    }
  },


  computed: {
    src()   {return this.bank.src ?? null},
    name()  {return stemName(parse(this.src ?? '')?.path ?? '') ||
      this.bank.name || 'PM Preset'},
    shown() {return Math.min(this.presets.length - 1,
      Math.max(0, this.bank.preset | 0))},
    preset() {return this.presets[this.shown]},
  },


  watch: {
    src: {immediate: true, handler() {this.load()}},

    // Unsaved work is asked about before the panel lets go of it
    dirty(on) {
      if (on) panel.guard = this._guard ??= () => this.confirmLeave()
      else this.unguard()
    },
  },


  unmounted() {
    this.unguard()
    if (this.dirty) this.revert()
  },


  methods: {
    async load() {
      this.undos = []
      this.redos = []
      this.dirty = false
      this.error = null
      const src  = this.src

      try {
        const presets = src ? await readPresets(src) : null
        if (this.src != src) return
        this.presets = clone(presets?.length ? presets : [initPreset()])

      } catch (e) {
        if (this.src == src) this.error = e.message
      }
    },


    // A field of preset `i` set, by its path in the preset
    put(i, path, value) {
      const o = path.slice(0, -1).reduce((o, k) => o[k], this.presets[i])
      o[path.at(-1)] = value
    },


    // --- the edit stack ------------------------------------------------------
    // An edit records where it started, which the field supplied: a drag has
    // already moved the preset by the time it lands, so the preset cannot say
    onEdit({path, value, start, desc}) {
      const i = this.shown
      this.put(i, path, value)
      this.undos.push({i, path, value, start, desc})
      this.redos = []
      this.dirty = true
      this.hear()
    },


    onPreview({path, value}) {
      this.put(this.shown, path, value)
      this.hear()
    },


    hostUndo() {
      const e = this.undos.pop()
      if (!e) return
      this.put(e.i, e.path, e.start)
      this.redos.push(e)
      this.dirty = true
      this.hear()
    },


    hostRedo() {
      const e = this.redos.pop()
      if (!e) return
      this.put(e.i, e.path, e.value)
      this.undos.push(e)
      this.dirty = true
      this.hear()
    },


    // The bank as it now is, on the component.  A copy: what is posted to the
    // worker must not be the reactive one.  Marked as an EDIT, which is what
    // lets a held note hear it: any other change of presets waits for the
    // next note (see audio/PM6.onEdit).
    hear() {
      const {id, port} = this.audition
      this.$root.engine?.previewEdit(id, [
        ['set', ['data', '_edit'], performance.now()],
        ['set', ['data', '_presets'], [clone(this.preset)]]], port)
    },


    unguard() {
      if (panel.guard && panel.guard == this._guard) panel.guard = null
    },


    // The component back on its file: what it was sent is forgotten, and the
    // resolve sends the file again
    revert() {
      forgetComp(this.audition.id)
      this.$root.resolveMedia()
    },


    // --- saving --------------------------------------------------------------
    save() {
      this.saving = true
      return new Promise(r => this._saved = r)
    },


    // A .syx is a COPY in another format: the bank is still unsaved, and the
    // component stays on its own file
    async onSave(dest) {
      this.saving = false
      this.busy   = 'Saving'
      let uri = null

      try {
        uri = await saveMediaTo(
          {type: 'PM6Bank', data: {presets: this.presets}}, dest)
        this.$emit('msg', `Saved ${stemName(parse(uri).path)}`)

        if (dest.format?.id != 'syx') {
          this.dirty = false
          if (uri != this.src) this.$emit('saved', uri)
        }

      } catch (e) {
        this.error = e.message
        this.$emit('msg', `Could not save: ${e.message}`)

      } finally {
        this.busy = ''
        this._saved?.(uri)
        this._saved = null
      }
    },


    onSaveClose() {
      this.saving = false
      this._saved?.(null)
      this._saved = null
    },


    // --- leaving -------------------------------------------------------------
    async confirmLeave() {
      if (!this.dirty) return true

      const choice = await this.$root.$refs.confirmDialog.open({
        title:   'Unsaved changes',
        message: `Save the changes to “${this.name}”?`,
        buttons: [{name: 'save', label: 'Save', accept: true},
          {name: 'discard', label: 'Discard'},
          {name: 'cancel', label: 'Cancel'}],
      })

      if (choice == 'save') return !!await this.save()
      return choice == 'discard'
    },


    async leave() {
      const dirty = this.dirty
      if (!await this.confirmLeave()) return

      if (dirty && this.dirty) this.revert()
      this.dirty = false
      this.$emit('done')
    },
  },
}
</script>


<template lang="pug">
.pm6-editor(tabindex="-1", @keydown="onKeys", @pointerdown="takeFocus")
  .f6-bar.panel-bar
    button(v-help="'tool.back'", title="Done editing", @click="leave")
      i.fa.fa-chevron-left
    button(v-help="'tool.save'", :disabled="!!busy",
      title="Save to the library", @click="save")
      i.fa.fa-floppy-o
    span.pb-rule
    PanelSteps(:undoable="!!undos.length", :redoable="!!redos.length",
      :undoDesc="undos.at(-1)?.desc", :redoDesc="redos.at(-1)?.desc",
      @undo="hostUndo", @redo="hostRedo")
    span.f6-name {{name}}{{dirty ? ' *' : ''}}

  .f6-msg(v-if="error") {{error}}
  .f6-body
    Pm6Preset(:preset="preset", editable, @edit="onEdit", @preview="onPreview")

  MediaGallery(v-if="saving", mode="save", place="pm6", :src="src",
    :name="name", @save="onSave", @close="onSaveClose")
</template>


<style lang="stylus">
.pm6-editor
  display flex
  flex 1
  flex-direction column
  min-height 0
  min-width 0
  outline none

  .f6-bar
    flex none

  .f6-name
    margin-left 8px
    color #9ab

  .f6-msg
    flex none
    padding 4px 8px
    color #f88
    font-size 11px

  .f6-body
    flex 1
    min-height 0
    overflow-x auto
    overflow-y hidden
</style>
