<script>
import FrameEditor  from '../ui/FrameEditor.vue'
import MediaGallery from './MediaGallery.vue'
import Patch       from '../engine/Patch.js'
import {saveMediaTo} from '../engine/mediaSave.js'
import {parse, stemName, format, isWaveDoc} from '../engine/MediaRegistry.js'
import {docOf, docFile, blankFrame, DEF_SRC} from '../engine/frameDoc.js'
import {docFromSamples} from '../engine/wtWave.js'
import {readTableDoc, writeItem} from '../engine/wavetableFile.js'
import WaveTable, {defaultFrames, SIZE} from '../algo/WaveTable.js'
import {docLevels, forgetComp, frameLevelOp} from '../engine/MediaResolve.js'
import panel       from './panelState.js'
import {gestureSnap, gestureInverse, restoreOps} from '../ui/gestureSnap.js'

// Any wavetable, opened straight out of the library with no project around it --
// a `.skwerl-wt` as the descriptions it holds, a `.wav` as one `raw` frame per
// frame in the table (see engine/wavetableFile.js).  Editing a `.wav` and saving it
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
// SampleEditor.confirmLeave).
//
// The editor's views address `config.data`, so what they are handed is a config:
// there is no component behind this one, so it makes one (see uiElement.elValue).
// Nothing else on it is read -- no graph, no audio -- which is why `state` and
// `inputs` are empty rather than pretended.  Provided as `panelHost` for the same
// reason a panel does: that is what says which component the views are OF.
//
// ...or a SESSION on the table a Wavetable plays, opened by its panel's pencil
// (see docs/Wavetable_Refs.md).  Then `bag` is the component's and `audition`
// names it: the document is whatever it plays -- its file, an inline copy an
// older project holds, or the built-in table -- and every change is heard on
// that component as it is made, without the project holding any of it.  Saving
// writes the file, which every component playing it then hears (see
// MediaResolve.forgetUri), and `saved` says where it went so the component can
// be pointed at it.
//
// Save is the media browser, always, at the file's own folder and name: keep
// both and it goes over the file, change either and it is a new one.  The [X]
// ends the edit -- the session, or the editor in the media tab -- asking first
// about anything unsaved.
export default {
  name:       'WaveDocEditor',
  components: {FrameEditor, MediaGallery},
  emits:      ['msg', 'saved', 'done'],

  // The views ask for both rather than naming `$root.command`, which is what lets
  // one editor write into a patch and into this (see ui/editHost.js)
  provide() {return {editHost: this, panelHost: this}},


  props: {
    // {uri, path, name}, and `version` {stamp, doc} for one of its earlier
    // saves, opened as unsaved work on the file (see App.fileHistory)
    item:     {type: Object, default: null},
    bag:      {type: Object, default: null},  // ...or a component's table
    audition: {type: Object, default: null},  // {id, port}: heard there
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
      saving: false,        // the browser is up, asking where
    }
  },


  computed: {
    id()   {return ''},          // no graph, so nothing addresses this one
    src()  {return this.item?.uri ?? this.bag?.src ?? null},
    // ...and which of its items, where the file is a set (see
    // engine/wavetableFile.js): a bank may point into one
    itemAt() {return this.item ? 0 : this.bag?.item | 0},
    from()   {return `${this.src}@${this.itemAt}`},
    name() {
      return (this.itemAt && this.bag?.name) ||
        stemName(parse(this.src ?? '')?.path ?? '') || 'Wavetable'
    },


    hostUndoable() {return !!this.undos.length},
    hostRedoable() {return !!this.redos.length},
    // What a step would do, so the button can say it
    hostUndoDesc() {return this.undos[this.undos.length - 1]?.desc ?? ''},
    hostRedoDesc() {return this.redos[this.redos.length - 1]?.desc ?? ''},
  },


  watch: {
    from: {immediate: true, handler() {this.load()}},

    // A session with unsaved work is asked about before the panel it is in
    // lets go of it (see panelState.guard)
    dirty(on) {
      if (!this.audition) return
      if (on) panel.guard = this._guard ??= () => this.confirmLeave()
      else this.unguard()
    },
  },


  // A session closed with the panel: asked first where there was work to lose,
  // and the component back on its file where it was discarded
  unmounted() {
    this.unguard()
    if (this.audition && this.dirty) this.revert()
  },


  methods: {
    async load() {
      this.undos = []
      this.redos = []
      this.dirty = false
      this.error = null

      const src  = this.src
      const from = this.from
      const bag  = this.bag ?? {}
      if (!src && !this.audition) return

      try {
        const doc = this.item?.version?.doc
          ?? (src ? await readTableDoc(src, undefined, this.itemAt)
            : bag.frames?.length ? {frames: bag.frames}
              : bag.table ? docFromSamples(WaveTable.decodeBase64(bag.table),
                bag.frameSize || 2048)
                : docFromSamples(defaultFrames(), SIZE))

        // The selection may have moved on while that read was in flight
        if (this.from != from) return

        this.comp.data = {...docOf(doc), frame: 0, eq: DEF_SRC}
        this.dirty     = !!this.item?.version

      } catch (e) {
        if (this.from == from) this.error = e.message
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
      this.hear(patch)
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
      this.hear(patch)
    },


    // ...and one abandoned, which puts the document back to before it
    hostCancel() {
      if (!this._snap) return
      Patch.apply(this.comp, restoreOps(this._snap, this.comp, []))
      this._snap = null
      this.hear()
    },


    // The document as it now is, heard on the component a session is on.  A
    // change to ONE frame goes as that frame, which is the cheap path a drag
    // takes (see MediaResolve.frameLevelOp); anything else -- a frame added or
    // taken away, several at once, an undo -- as the whole table.
    hear(patch) {
      if (!this.audition) return

      const frames = this.comp.data.frames
      const at     = new Set(patch?.map(([, p]) =>
        p[1] == 'frames' && Number.isInteger(p[2]) ? p[2] : -1))
      const one    = at.size == 1 && !at.has(-1) && [...at][0] < frames.length

      const ops = one
        ? [frameLevelOp(frames[[...at][0]], [...at][0], frames.length)]
        : [...Object.entries(docLevels(this.comp.data))
          .map(([k, v]) => ['set', ['data', k], v]), ['set', ['data', '_frame'], null]]

      this.$root.engine?.previewEdit(this.audition.id, ops, this.audition.port)
    },


    unguard() {if (panel.guard && panel.guard == this._guard) panel.guard = null},


    // ...and the component back on its file, as it was before the session: what
    // it was sent is forgotten, and the resolve sends it again
    revert() {
      forgetComp(this.audition.id)
      this.$root.resolveMedia()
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
      this.hear(e.inverse)
    },


    hostRedo() {
      const e = this.redos.pop()
      if (!e) return

      Patch.apply(this.comp, e.patch)
      this.undos.push(e)
      this.dirty = true
      this.hear(e.patch)
    },


    // --- saving ---------------------------------------------------------------
    // The browser, and what it said: the uri written, or null for none.  A
    // promise, so leaving can wait on a Save it asked for (see confirmLeave).
    save() {
      this.saving = true
      return new Promise(r => this._saved = r)
    },


    // Written through the same table a component's Save goes through, so a
    // document written from here and one written from a patch are the same file
    // (see engine/mediaSave.js).  The browser has already asked about anything it
    // replaces.  A write says so to everything listening, and every component
    // playing the file is sent it again (see App, MediaResolve.forgetUri).
    //
    // A `.wav` is a COPY in another format: the document it came from is still
    // unsaved, and nothing is pointed at samples that lost its descriptions.
    async onSave(dest) {
      this.saving = false
      this.busy   = 'Saving'
      let uri = null

      try {
        // Over its own file, the item it came from: the rest of a set stays
        const own = format(dest.source ?? 'user', dest.kind, dest.path)
        if (own == this.src && isWaveDoc(dest.path))
          await writeItem(uri = own, this.itemAt, this.comp.data)
        else uri = await saveMediaTo({type: 'WaveDoc',
          data: docFile(this.comp.data)}, dest)
        this.$emit('msg', `Saved ${stemName(parse(uri).path)}`)

        if (dest.format?.id != 'wav') {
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


    // Back: the session ended, or the editor closed.  Asked about unsaved
    // changes either way; the media tab asks by itself as it closes, and on the
    // way out a discarded session's component goes back to its file.
    async leave() {
      if (!this.audition) return this.$emit('done')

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
.wd-editor
  .wd-msg(v-if="error") {{error}}

  //- Always editing: the pencil is for a view that only shows a table, and
  //- this one IS the edit (see ui/FrameEditor.vue, `editing`)
  FrameEditor(:editing="true")
    //- Back, then Save, lead the bar, as back leads a clip's editor and Open and
    //- Save every other panel toolbar (see ui/editor/EditorBar.vue,
    //- ui/PanelFile.vue).  It was an [X] after Save (Joseph, 2026-10-01).
    //- Nothing to open: this document was opened to get here.
    template(#file)
      button(v-help="'tool.back'", title="Done editing", @click="leave")
        i.fa.fa-chevron-left
      button(v-help="'tool.save'", :disabled="!!busy",
        title="Save to the library", @click="save")
        i.fa.fa-floppy-o

  MediaGallery(v-if="saving", mode="save", place="wavetable", :src="src",
    :name="name", @save="onSave", @close="onSaveClose")
</template>


<style lang="stylus">
.wd-editor
  display flex
  flex 1
  flex-direction column
  min-height 0
  min-width 0

  .wd-msg
    flex none
    padding 4px 8px
    color #f88
    font-size 11px
</style>
