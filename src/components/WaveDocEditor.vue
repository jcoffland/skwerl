<script>
import DropMenu    from './DropMenu.vue'
import FrameEditor from '../ui/FrameEditor.vue'
import Patch       from '../engine/Patch.js'
import {SAVABLE}   from '../engine/mediaSave.js'
import registry, {format, isWaveDoc, stemName, WT_EXT}
  from '../engine/MediaRegistry.js'
import {docOf, docFile, blankFrame, DEF_SRC} from '../engine/frameDoc.js'
import {loadDoc}   from '../engine/wtWave.js'
import {gestureSnap, gestureInverse} from '../ui/gestureSnap.js'

const KIND = 'wavetable'


// Any wavetable, opened straight out of the library with no project around it --
// a `.skwerl-wt` as the descriptions it holds, a `.wav` as one `raw` frame per
// frame in the table (see engine/wtWave.loadDoc).  Editing a `.wav` and saving it
// writes a document beside it, since samples cannot carry a description back.
//
// The other half of the same editor the Distortion's panel is -- the same
// document, the same views, the same frame logic (see ui/FrameEditor.vue) -- so
// what is here is only what a file needs and a patch does not: reading one,
// saving one, and a dirty flag.
//
// What differs is the SCOPE.  There is no component and no project stack, so this
// owns the edits and Ctrl-Z here means this document, which is the rule the whole
// app already follows (see App.undo and docs/Wavetable_Editor.md, Undo).  It is
// therefore the standalone case that doc describes: its own stack, a dirty flag,
// and a save-or-discard gate on the way out -- the same contract the wave editor
// has, because the panel asks both of them the same question (see MediaPanel and
// WaveEditor.confirmLeave).
//
// The editor's views address `config.data`, so what they are handed is a config:
// there is no component behind this one, so it makes one (see uiElement.elValue).
// Nothing else on it is read -- no graph, no audio -- which is why `state` and
// `inputs` are empty rather than pretended.  Provided as `panelHost` for the same
// reason a panel does: that is what says which component the views are OF.
export default {
  name:       'WaveDocEditor',
  components: {DropMenu, FrameEditor},
  emits:      ['msg'],

  // The views ask for both rather than naming `$root.command`, which is what lets
  // one editor write into a patch and into this (see ui/editHost.js)
  provide() {return {editHost: this, panelHost: this}},


  props: {
    item: {type: Object, required: true},   // {uri, path, name}
  },


  // Not reactive: what the document was before the gesture in progress, so its
  // commit can be inverted (see ui/gestureSnap.js)
  created() {this._snap = null},


  data() {
    return {
      comp:  {type: 'WaveDoc', data: {frames: [blankFrame()], frame: 0,
        eq: DEF_SRC}, inputs: {}, state: {}},
      undos: [],
      redos: [],
      dirty: false,
      busy:  '',
      error: null,
    }
  },


  computed: {
    id()   {return ''},          // no graph, so nothing addresses this one
    name() {return stemName(this.item?.path ?? '') || 'Wavetable'},

    hostUndoable() {return !!this.undos.length},
    hostRedoable() {return !!this.redos.length},
    // What a step would do, so the button can say it
    hostUndoDesc() {return this.undos[this.undos.length - 1]?.desc ?? ''},
    hostRedoDesc() {return this.redos[this.redos.length - 1]?.desc ?? ''},


    fileMenu() {
      return [
        {label: 'Save',     icon: 'fa-floppy-o', hotkey: 'Ctrl-S',
          disabled: !this.dirty},
        {label: 'Save As…', icon: 'fa-files-o',  act: 'as'},
        {type: 'separator'},
        {label: 'Export .wav…', icon: 'fa-download', act: 'wav'},
      ]
    },
  },


  watch: {
    'item.uri': {immediate: true, handler() {this.load()}},
  },


  methods: {
    async load() {
      this.undos = []
      this.redos = []
      this.dirty = false
      this.error = null

      const item = this.item
      if (!item?.uri) return

      try {
        const doc = await loadDoc(item.uri)

        // The selection may have moved on while that read was in flight
        if (this.item?.uri != item.uri) return

        this.comp.data = {...docOf(doc), frame: 0, eq: DEF_SRC}

      } catch (e) {
        if (this.item?.uri == item.uri) this.error = e.message
      }
    },


    // --- the edit stack -------------------------------------------------------
    // Whole descriptions in and out, which is what makes a stack this simple
    // enough to be worth having: the ops are their own inverses and nothing has
    // to be rebased (see ui/FrameEditor.vue)
    hostEdit(patch, inverse, desc) {
      Patch.apply(this.comp, patch)
      // ...with whatever the view read out of a document a preview had already
      // moved put right, the commit ending the gesture (see ui/gestureSnap.js)
      this.undos.push({patch, inverse: gestureInverse(inverse, this._snap), desc})
      this._snap = null
      this.redos = []
      this.dirty = true
    },


    // A drag on its way.  There is no worker to send it to, so it lands on the
    // document itself and leaves no undo entry -- which is exactly what a preview
    // is, and the commit that follows carries the whole description anyway.
    //
    // What it was before the gesture goes first: the view about to build that
    // commit's inverse reads the document, and this is what moves it under them.
    hostPreview(patch) {
      this._snap ??= gestureSnap(this.comp)
      Patch.apply(this.comp, patch)
    },


    // Applied, kept, and on no stack: editor state rather than the document.
    // Which frame is on show is the only one, and it does not make a file dirty.
    hostSet(patch) {Patch.apply(this.comp, patch)},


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


    // --- saving ---------------------------------------------------------------
    onFile(item) {
      switch (item.act) {
      case 'as':  return this.saveAs('WaveDoc', WT_EXT, 'Save Wave Doc')
      case 'wav': return this.saveAs('WaveDocWav', '.wav', 'Export Wavetable')
      }

      return this.save()
    },


    // Over the file it was opened from, which is what Save means.  A `.wav` opened
    // for editing saves as a document instead: its shapes are `raw` frames now and
    // writing them back as samples would keep throwing the descriptions away.
    async save() {
      const path = isWaveDoc(this.item.path)
        ? this.item.path : `${stemName(this.item.path)}${WT_EXT}`

      return this.write(path, 'WaveDoc')
    },


    async saveAs(type, ext, title) {
      const name = await this.$root.prompt({title, value: this.name})
      if (!name) return null

      return this.write(name.endsWith(ext) ? name : name + ext, type,
        ext == WT_EXT)
    },


    // Written through the same table a component's Save goes through, so a
    // document written from here and one written from a patch are the same file
    // (see engine/mediaSave.js).
    //
    // `clean` is false for the .wav export: that is a copy in another format, and
    // the document it came from is still unsaved.
    async write(path, type, clean = true) {
      this.busy = 'Saving'

      try {
        const body = SAVABLE[type].data({type, data: docFile(this.comp.data)})

        // Falsy means the overwrite was declined, and then nothing was saved --
        // so the dirty flag has to stay up (see MediaRegistry.put)
        if (!await registry.put(KIND, path, body)) return null

        if (clean) this.dirty = false
        this.$emit('msg', `Saved ${path}`)

        return format('user', KIND, path)

      } catch (e) {
        this.error = e.message
        this.$emit('msg', `Could not save: ${e.message}`)
        return null

      } finally {
        this.busy = ''
      }
    },


    // --- leaving --------------------------------------------------------------
    // False means stay, and the panel puts the selection back (see MediaPanel)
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
.wd-editor
  .wd-msg(v-if="error") {{error}}

  FrameEditor
    //- Leads the bar, where Open and Save lead every other panel toolbar (see
    //- ui/PanelFile.vue).  A MENU rather than the pair: there is nothing to open
    //- -- this document was opened from the library to get here -- and three
    //- ways to write it out, which is more than two buttons can say.
    template(#file)
      DropMenu(label="File", :items="fileMenu", @select="onFile")

    template(#tools)
      span.wd-name(:class="{dirty}") {{name}}{{dirty ? ' •' : ''}}
</template>


<style lang="stylus">
.wd-editor
  display flex
  flex 1
  flex-direction column
  min-height 0
  min-width 0

  .wd-name
    flex none
    color #ccc
    font-size 12px
    max-width 220px
    overflow hidden
    text-overflow ellipsis
    white-space nowrap

    &.dirty
      color #ffaa00

  .wd-msg
    flex none
    padding 4px 8px
    color #f88
    font-size 11px
</style>
