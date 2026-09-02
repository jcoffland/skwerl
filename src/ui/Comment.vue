<script>
import Dialog   from '../components/Dialog.vue'
import Markdown from './Markdown.vue'
import {elValue, elDataPath} from '../components/uiElement.js'
import {isPrimary, ctrlKey} from './pointer.js'


// Front panel of the Comment component: renders config.data.text as Markdown.
// Double-click opens the source in a dialog; a plain press falls through to the
// grid, so the box still drags and selects like any other component.  Ctrl
// belongs to the grid's copy drag and is never ours.
export default {
  name:       'Comment',
  components: {Dialog, Markdown},

  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    ui:     {type: Object, default: {}},
  },


  data() {return {editing: false, draft: '', accepted: false}},


  computed: {
    name() {return this.comp.name || 'Comment'},
    text() {return elValue(this.comp, this.ui)?.text ?? ''},
  },


  methods: {
    // Double-click opens the editor.  The grid captures the pointer, which
    // swallows the DOM dblclick, so it is detected by timing here -- as the
    // grid itself does for opening a compound.
    onPointerDown(e) {
      // A link keeps the press, so it stays clickable: the grid's pointer
      // capture would otherwise swallow the click
      if (e.target.closest('a[href]')) return e.stopPropagation()

      const now = Date.now()
      const dbl = now - (this.lastDown || 0) < 400
      this.lastDown = now
      if (!dbl || !isPrimary(e) || ctrlKey(e)) return

      e.preventDefault()
      e.stopPropagation()
      this.open()
    },


    // The dialog owns Escape and the backdrop; it only has to exist first
    async open() {
      if (this.editing) return
      this.draft    = this.text
      this.accepted = false
      this.editing  = true

      await this.$nextTick()
      this.$refs.edit.focus()
      await this.$refs.dialog.open()

      this.editing = false
      if (this.accepted) this.commit()
    },


    close(accept = false) {
      this.accepted = accept
      this.$refs.dialog.close()
    },


    // Undoable, and persisted with the project (see the `edit` command)
    commit() {
      const prev = this.text
      const text = this.draft
      if (prev === text) return

      const at = [...elDataPath(this.comp, this.ui), 'text']

      this.$root.command('edit', {id: this.compID, port: this.port,
        desc:    'edit comment',
        patch:   [['set', at, text]],
        inverse: [['set', at, prev]]})
    },
  },
}
</script>


<template lang="pug">
.comment(@pointerdown="onPointerDown")
  Markdown(:text="text", title="Double-click to edit")

  Dialog.comment-dialog(v-if="editing", ref="dialog", icon="comment-o",
    :title="name")
    textarea.comment-src(ref="edit", v-model="draft", spellcheck="false",
      placeholder="Markdown…", @keydown.enter.ctrl.prevent="close(true)")

    template(#footer)
      button.cancel-button(@click="close(false)")
        .fa.fa-times
        label Cancel

      button.accept-button(@click="close(true)")
        .fa.fa-check
        label OK
</template>


<style lang="stylus">
.comment
  flex 1
  display flex
  min-height 0
  min-width 0
  overflow hidden

// The shared frame (see Dialog.vue), sized for an editor
.comment-dialog
  width 60vw
  max-width none
  height 60vh
  max-height none

  .dialog-content
    display flex
    padding 0
    overflow hidden

  .comment-src
    flex 1
    min-height 0
    min-width 0
    padding 8px 10px
    border none
    outline none
    background #111
    color #ddd
    resize none
    font-family monospace
    font-size 13px
    line-height 1.4
    white-space pre-wrap
</style>
