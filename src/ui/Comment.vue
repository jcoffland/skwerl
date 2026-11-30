<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Markdown from './Markdown.vue'
import editHost from './editHost.js'
import {elValue, elDataPath} from '../components/uiElement.js'


// Front panel of the Comment component: renders config.data.text as Markdown.
// A plain press falls through to the grid, so the box still drags and selects
// like any other component.  Ctrl belongs to the grid's copy drag and is never
// ours.
//
// The SOURCE is edited in the panel and nowhere else (Joseph, 2026-09-04): the
// pencil in its corner swaps the render for a text area.  It was a dialog
// opened by a double-click, and once a click opened the panel that was a second
// editor for the same text -- and the one with less room to show it.  So the
// mode is the CONTEXT this is drawn in, as every other view decides it (see
// ui/elBox.js), and the dialog is gone.
export default {
  name:       'Comment',
  mixins:     [editHost],
  components: {Markdown},
  panel:      true,
  panelIcon:  'fa-comment-o',
  inject:     {panelHost: {default: null}},

  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    ui:     {type: Object, default: {}},
  },


  data() {return {editing: false}},


  computed: {
    inPanel() {return !!this.panelHost},
    text()    {return elValue(this.comp, this.ui)?.text ?? ''},
  },


  methods: {
    // A link keeps the press, so it stays clickable: the grid's pointer capture
    // would otherwise swallow the click
    onPointerDown(e) {
      if (e.target.closest('a[href]')) e.stopPropagation()
    },


    // The wheel is the GRID's -- it zooms with it -- and it stays the grid's
    // unless the note has somewhere to scroll, which a note too long for its
    // box has.  Stopping it here is also what SCROLLS it: the grid's handler is
    // what calls preventDefault, so an event that never reaches it is left to
    // the browser (see Grid.vue's `.grid-container`).
    onWheel(e) {
      const el = this.$refs.edit ?? this.$refs.note?.$el
      if (el && el.clientHeight < el.scrollHeight) e.stopPropagation()
    },


    // The pencil.  Leaving the editor commits through the field's own blur
    // rather than a second path to the same edit -- the pencil is a `div` and
    // takes no focus, so nothing else would take it away.
    toggle() {
      if (this.editing) this.$refs.edit?.blur()
      this.editing = !this.editing
      if (this.editing) this.$nextTick(() => this.$refs.edit?.focus())
    },


    // Undoable, and persisted with the project (see the `edit` command).  Read
    // off the field rather than a draft copy, as a name is (see TextCtrl): the
    // source shown IS `text`, so an undo while editing lands in it.
    commit() {
      const text = this.$refs.edit?.value
      if (text == null) return

      this.hostEditAt([...elDataPath(this.comp, this.ui), 'text'], text,
        this.text, 'edit comment')
    },
  },


  // Nothing else is going to ask for it: the panel's tab was switched away, and
  // removing a focused field fires no blur
  beforeUnmount() {if (this.editing) this.commit()},
}
</script>


<template lang="pug">
//- `el-stack` because the note lays itself out: the shared box centres its
//- child, which a knob wants and a page of text does not -- it read as
//- vertically centred, and the text area it swaps to was only as tall as what
//- had been typed into it (see src/base.styl)
.comment.el-stack(:class="{roomy: inPanel}", @pointerdown="onPointerDown",
  @wheel="onWheel")
  textarea.comment-src(v-if="editing", ref="edit", :value="text",
    spellcheck="false", placeholder="Markdown…", @change="commit",
    @blur="commit")
  //- On the element and not on `.comment`: `.markdown` sets a size of its own,
  //- and a class rule beats anything the note inherits
  Markdown(v-else, ref="note", :text="text",
    :style="{fontSize: ui.fontSize}")

  //- One look for every corner button in the app (see src/base.styl)
  .corner-btn(v-if="inPanel", :class="{on: editing}", @click="toggle",
    :title="editing ? 'Done editing' : 'Edit the note'")
    .fa.fa-pencil
</template>


<style lang="stylus">
.comment
  flex 1
  display flex
  min-height 0
  min-width 0
  overflow hidden

  // Room to read it in, which is what the panel is for
  &.roomy
    position relative

    .markdown
      padding 4px 8px
      font-size 10pt
      user-select text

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
