<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import SampleEditor from './SampleEditor.vue'
import MediaGallery from '../../../components/MediaGallery.vue'
import ProgressBar  from '../../../components/ProgressBar.vue'
import Patch        from '../../../engine/Patch.js'
import sampleBag from './sampleBag.js'
import {sampleFields} from '../../../engine/sampleFile.js'
import {stemName, isSampleDoc} from '../../../engine/MediaRegistry.js'
import {EDIT_SECONDS} from '../../../engine/samplePages.js'


// A sample document, opened straight out of the library with no project around
// it (see engine/sampleDoc.js) -- and any other audio in the library, which
// opens as a new document over the file: every sample is edited in regions
// (Joseph, 2026-10-12).  Saving one of those is a new .skwerl-samp, never the
// file it reads.  The same wave editor a lane's sample clip opens,
// on the same kind of bag (see SampleClipEditor.vue) -- what is here is only
// what a file needs and a clip does not: reading one, saving one, and a dirty
// flag.
//
// What differs is the SCOPE, as it does for a wavetable opened the same way
// (see WaveDocEditor.vue): no component and no project stack, so this owns the
// edits and Ctrl-Z in the editor means this document.
export default {
  name:       'SampleDocEditor',
  components: {SampleEditor, MediaGallery, ProgressBar},
  mixins:     [sampleBag],
  emits:      ['msg'],

  // The editor inside this one writes and steps through here, Ctrl-Z included
  provide() {return {editHost: this}},


  props: {
    item: {type: Object, required: true},   // {uri, path, name}
  },


  data() {
    return {
      comp:     {data: null},
      editing:  null,          // the buffer the editor is open on
      undos:    [],
      redos:    [],
      dirty:    false,
      browsing: null,
      error:    null,
    }
  },


  watch: {
    'item.uri': {immediate: true, handler() {this.load()}},
    // The file, its edits and its values -- anything the buffer is derived from
    editKey() {this.rebuild()},
  },


  computed: {
    own()  {return this.comp.data},
    name() {return this.own?.name || stemName(this.item.path)},

    hostDirty()    {return this.dirty},
    hostUndoable() {return !!this.undos.length},
    hostRedoable() {return !!this.redos.length},
    hostUndoDesc() {return this.undos[this.undos.length - 1]?.desc ?? ''},
    hostRedoDesc() {return this.redos[this.redos.length - 1]?.desc ?? ''},

    // The browser's second accept: a REPLACE keeps the regions and effects an
    // OPEN drops (see ui/kinds/sample/sampleBag.replaceSrc)
    replaceAlt() {return this.own?.regions?.length ? 'Replace audio' : ''},

    empty() {
      return this.error || (!this.own || this.busy ? 'Loading…'
        : 'This sample is too long to edit here')
    },
  },


  methods: {
    dataPath() {return ['data']},


    async load() {
      this.undos = []
      this.redos = []
      this.dirty = false
      this.error = null

      const item = this.item

      try {
        const bag = await sampleFields(item.uri, item.name)
        if (this.item.uri == item.uri) this.comp.data = bag

      } catch (e) {
        if (this.item.uri == item.uri) this.error = e.message
      }
    },


    // The file with the document's edits replayed onto it (see sampleBag)
    async rebuild() {
      if (!this.own?.src) return this.editing = this.blank()

      try {
        // As long as the editor will hold, not a component: there is nothing
        // else here to share the memory with (see samplePages.EDIT_SECONDS)
        const got = await this.sampleBuf(EDIT_SECONDS)
        this.editing = got ? {name: this.name, ...got} : null

      } catch (e) {
        this.error   = `Cannot show sample: ${e.message}`
        this.editing = null
      }
    },


    // --- the edit stack ------------------------------------------------------
    hostEdit(patch, inverse, desc) {
      Patch.apply(this.comp, patch)
      this.undos.push({patch, inverse, desc})
      this.redos = []
      this.dirty = true
    },


    hostUndo() {
      const e = this.undos.pop()
      if (!e) return

      Patch.apply(this.comp, e.inverse)
      this.redos.push(e)
      this.dirty = true
    },


    hostRedo() {
      const e = this.redos.pop()
      if (!e) return

      Patch.apply(this.comp, e.patch)
      this.undos.push(e)
      this.dirty = true
    },


    // Opening a plain file starts the document over on it, where a document
    // opened brings its own regions and loop
    async onPickMedia(files, how) {
      const f = files?.[0]
      this.browsing = null
      if (!f) return

      if (how == 'alt') return this.replaceSrc(f.uri, f.name)

      this.commit({regions: null, play: null, slip: 0,
        ...await sampleFields(f.uri, f.name)}, 'load sample')
    },


    // --- saving --------------------------------------------------------------
    // Over the file it was opened from, which is what Save means.  Written by the
    // editor, which holds the document measured against its file (see
    // SampleEditor.saveDoc); Save As is the editor's own Save.
    //
    // Unless that file is the AUDIO: a document written over it would be a page
    // of JSON where the sample was, so it is a Save As, under a name of its own.
    save() {
      const wave = this.$refs.wave
      if (!isSampleDoc(this.item.path)) return wave?.openSave() ?? null

      return wave?.saveDoc({kind: 'sample', path: this.item.path,
        source: 'user'}) ?? null
    },


    // False means stay, and the panel keeps this open (see MediaPanel)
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
  },
}
</script>


<template lang="pug">
.sd-editor
  //- `report` is what makes the edits land on this document rather than on
  //- one of the editor's own: it hands back what was done and waits to be given
  //- the result (see SampleEditor)
  SampleEditor(v-if="editing", ref="wave", :audio="editing",
    :values="own?.params", :bag="own", report,
    @doc="onDoc", @saved="dirty = false",
    @browse="browsing = $event || 'open'", @msg="$emit('msg', $event)")

  //- The decode says nothing of how far it has got, so the bar sweeps (see
  //- SampleEditor's own, for a clip it reads itself)
  .sd-empty(v-else)
    | {{empty}}
    ProgressBar(v-if="busy && !error")

  MediaGallery(v-if="browsing", :mode="browsing", place="sample",
    :name="name", format="sample", :alt="replaceAlt",
    @pick="onPickMedia", @close="browsing = null")
</template>


<style lang="stylus">
.sd-editor
  flex 1
  display flex
  flex-direction column
  min-height 0
  min-width 0

  .sd-empty
    flex 1
    display flex
    flex-direction column
    align-items center
    justify-content center
    gap 10px
    color var(--empty)

    .progress-bar
      width min(360px, 80%)
</style>
