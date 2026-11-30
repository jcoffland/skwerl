<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
// Whether a modal dialog is up.  It draws in the top layer and makes the rest
// of the page inert, but a key still reaches the document -- so the global
// handlers ask this before taking one, or Escape closes the dialog and exits
// the compound behind it (see App.onKeyDown, Grid.onKeyDown).
export const modalOpen = () => !!document.querySelector('dialog:modal')


export default {
  name: 'Dialog',


  props: {
    icon:  {type: String},
    title: {type: String},
  },


  data() {
    return {resolve: null}
  },


  methods: {
    open() {
      this.$refs.dialog.showModal()
      return new Promise((resolve) => {this.resolve = resolve})
    },


    close(accept = false) {
      this.$refs.dialog.close()

      if (this.resolve) {
        this.resolve()
        this.resolve = null
      }
    }
  }
}
</script>


<template lang="pug">
//- Nothing leaks out.  A dialog draws in the top layer but is still a DOM
//- descendant of whatever rendered it, so a dialog opened from a component on
//- the grid would otherwise hand the grid every click (which captures the
//- pointer and eats it), every scroll and every right-click.
dialog.dialog(ref="dialog", @cancel.prevent="close(false)",
  @pointerdown.stop, @wheel.stop, @contextmenu.stop)
  .dialog-header
    slot(name="header")
      h2
        .fa(:class="`fa-${icon}`")
        span {{title}}

    .close-button(@click="close(false)")
      .fa.fa-times

  .dialog-content
    slot

  .dialog-footer
    slot(name="footer")
      button.cancel-button(@click="close(false)")
        .fa.fa-times
        label Close
</template>


<style lang="stylus">
// The one dialog frame.  Everything modal is this, sized by its own class --
// the enlarged views want most of the viewport, a prompt wants a strip.
.dialog
  // Takes its own clicks wherever it was rendered from.  pointer-events is
  // inherited and a control turns it off on its own root (see KnobCtrl,
  // ui/Panel) to let a drag through to the grid -- which the dialog opened
  // from it would otherwise inherit, leaving it visible and click-through.
  pointer-events auto
  background #1e1e1e
  border 1px solid #222
  width 90%
  max-width 600px
  max-height 80vh
  flex-direction column
  box-shadow 0 8px 32px rgba(0, 0, 0, 0.5)
  padding 0
  color #ddd
  margin auto

  &[open]
    display flex

  // Beats an ancestor's `> *` rule, which would otherwise override the closed
  // dialog's own `display: none` and leave a full-size panel over the page
  &:not([open])
    display none

  &::backdrop
    backdrop-filter blur(1px)

  .fa
    margin-right 0.5em

  .dialog-header, .dialog-footer
    padding 0.5em 1.25em

  .dialog-header
    display flex
    justify-content space-between
    align-items center
    border-bottom 1px solid #222

    h2
      margin 0
      font-size 20px
      font-weight 600

    // The browse/save pair an editor puts here (see ui/mediaHolder.js)
    .md-tools
      display flex
      gap 12px
      margin-left auto
      margin-right 16px
      background #111

      i
        color #9cf
        font-size 15px
        cursor pointer
        margin 0

        &:hover
          color #fff

    .close-button
      font-size 24px
      line-height 1
      cursor pointer
      color #aaa
      transition color 0.2s

      .fa
        margin 0

      &:hover
        color #fff

  .dialog-content
    flex 1
    background #111
    overflow-y auto
    padding 1.25em
    overflow-y auto
    overflow-x hidden

  .dialog-footer
    display flex
    justify-content flex-end
    gap 12px
    border-top 1px solid #222

    button
      padding 8px 12px
      border none
      border-radius 4px
      cursor pointer
      font-size 14px
      transition all 0.2s

      // What a dialog can't accept yet looks like it
      &[inert], &:disabled
        opacity 0.4
        cursor default

      &.cancel-button
        background #3a3a3a
        color #e0e0e0

        &:hover
          background #4a4a4a

      &.accept-button
        background #4a9eff
        color #fff

        &:hover
          background #5aafff
</style>
