<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Pm6Preset    from '../ui/Pm6Preset.vue'
import PanelSteps   from '../ui/PanelSteps.vue'
import MediaGallery from './MediaGallery.vue'
import editorKeys   from '../ui/editorKeys.js'
import docEditor    from '../ui/docEditor.js'
import {saveMediaTo} from '../engine/mediaSave.js'
import registry, {parse, stemName} from '../engine/MediaRegistry.js'
import {initPreset} from '../algo/SyxFile.js'


// The preset a PM-6's bank on show IS, edited, opened by its panel's pencil
// (see docs/PM6.md).  The bank is the project's own copy of it (see
// engine/carry.js), so every change is a project edit, heard as it is made:
// a visit in the project's history over that bank, Ctrl-Z here stepping its
// edits one at a time and the grid's taking the visit as one (see
// ui/docEditor.js, docs/Undo_and_Versions.md).
//
// Save puts the preset in your library, and the bank remembers it came from
// there (`from`), which is what Upgrade reads.  A .syx is a copy in another
// format, and remembers nothing.
export default {
  name:       'Pm6Editor',
  components: {Pm6Preset, PanelSteps, MediaGallery},
  mixins:     [docEditor, editorKeys],
  emits:      ['msg', 'done'],

  props: {
    id:    {type: String, required: true},  // the PM-6
    port:  {type: String, default: null},   // ...its element, on a face
    shown: {type: Number, required: true},  // the bank on show
    bank:  {type: Object, required: true},
  },


  data() {return {busy: '', saving: false}},


  computed: {
    docPath() {return ['data', 'banks', this.shown]},
    docDesc() {return 'edit preset'},
    preset()  {return this.bank?.ops ? this.bank : initPreset()},
    name()    {return this.preset.name || 'PM Preset'},
  },


  methods: {
    // An edit records where it started, which the field supplied: a drag has
    // already moved the preset by the time it lands, so the preset cannot say
    onEdit({path, value, start, desc}) {
      const at = [...this.docPath, ...path]
      this.hostEdit([['set', at, value]], [['set', at, start]], desc)
    },


    onPreview({path, value}) {
      this.hostPreview([['set', [...this.docPath, ...path], value]])
    },


    // --- saving --------------------------------------------------------------
    async onSave(dest) {
      this.saving = false
      this.busy   = 'Saving'

      try {
        const {from, ...preset} = this.preset
        const uri = await saveMediaTo({type: 'PM6Bank',
          data: {presets: [preset]}}, dest)
        this.$emit('msg', `Saved ${stemName(parse(uri).path)}`)

        const rec = dest.format?.id != 'syx' && await registry.item(uri)
        if (rec?.head) {
          const at = [...this.docPath, 'from']
          this.hostEdit([['set', at, {id: rec.id, version: rec.head}]],
            [['set', at, from]], 'save preset')
        }

      } catch (e) {
        this.$emit('msg', `Could not save: ${e.message}`)

      } finally {this.busy = ''}
    },
  },
}
</script>


<template lang="pug">
.pm6-editor(tabindex="-1", @keydown="onKeys", @pointerdown="takeFocus")
  .f6-bar.panel-bar
    button(v-help="'tool.back'", title="Done editing", @click="$emit('done')")
      i.fa.fa-chevron-left
    button(v-help="'tool.save'", :disabled="!!busy",
      title="Save to the library", @click="saving = true")
      i.fa.fa-floppy-o
    span.pb-rule
    PanelSteps(:undoable="hostUndoable", :redoable="hostRedoable",
      :undoDesc="hostUndoDesc", :redoDesc="hostRedoDesc",
      @undo="hostUndo", @redo="hostRedo")
    span.f6-name {{name}}

  .f6-body
    Pm6Preset(:preset="preset", editable, @edit="onEdit", @preview="onPreview")

  MediaGallery(v-if="saving", mode="save", place="pm6", :name="name",
    @save="onSave", @close="saving = false")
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

  .f6-body
    flex 1
    min-height 0
    overflow-x auto
    overflow-y hidden
</style>
