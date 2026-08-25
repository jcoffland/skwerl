<script>
import Dialog from '../components/Dialog.vue'
import {renderMarkdown} from '../algo/markdown.js'
import {elData} from '../components/uiElement.js'


// Front panel of the Comment component: renders config.data.text as Markdown.
// Double-click opens the source in a dialog; a plain press falls through to the
// grid, so the box still drags and selects like any other component.  Ctrl
// belongs to the grid's copy drag and is never ours.
export default {
  name:       'Comment',
  components: {Dialog},

  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    ui:     {type: Object, default: {}},
  },


  data() {return {editing: false, draft: '', accepted: false}},


  computed: {
    name() {return this.comp.name || 'Comment'},
    text() {return elData(this.comp, this.ui)?.text ?? ''},
    html() {return renderMarkdown(this.text)},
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
      if (!dbl || e.button || e.ctrlKey || e.metaKey) return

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

      this.$root.command('edit', {id: this.compID, port: this.port,
        desc:    'edit comment',
        patch:   [['set', ['data', 'text'], text]],
        inverse: [['set', ['data', 'text'], prev]]})
    },
  },
}
</script>


<template lang="pug">
.comment(@pointerdown="onPointerDown")
  //- Escaped and rendered by markdown.js, which passes no raw HTML through
  .comment-text(v-html="html", title="Double-click to edit")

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

  .comment-text
    flex 1
    min-height 0
    min-width 0
    padding 2px 4px
    overflow auto
    font-size 9pt
    line-height 1.35
    color #ccc
    text-align left
    cursor default
    user-select none
    word-wrap break-word

    > *:first-child
      margin-top 0

    > *:last-child
      margin-bottom 0

    h1, h2, h3, h4, h5, h6
      margin 0.4em 0 0.25em
      color #eee
      line-height 1.2

    h1
      font-size 1.5em
    h2
      font-size 1.3em
    h3
      font-size 1.15em
    h4, h5, h6
      font-size 1em

    p
      margin 0.35em 0

    ul, ol
      margin 0.25em 0
      padding-left 1.4em

    a
      color #4a9eff

    code
      padding 0 2px
      border-radius 2px
      background #1a1a1a
      font-family monospace

    pre
      margin 0.35em 0
      padding 3px 5px
      border-radius 3px
      background #1a1a1a
      overflow auto

      code
        padding 0
        background none

    table
      margin 0.35em 0
      border-collapse collapse

      th, td
        padding 1px 5px
        border 1px solid #444

      th
        background #2a2a2a
        color #eee

    blockquote
      margin 0.35em 0
      padding-left 6px
      border-left 2px solid #555
      color #aaa

    hr
      margin 0.5em 0
      border none
      border-top 1px solid #444

    del
      color #888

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
