<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import {dismissOn} from '../ui/dismiss.js'
import {keepWheel} from '../ui/pointer.js'
// A drop-down menu: a labelled button that opens a list under itself.
//
// The app's own hamburger is the reference for how one behaves and how one looks
// (see MainMenu.vue) -- click to open, click anywhere else to close, a row per
// item with an optional icon and hotkey, and dividers between groups.  That one
// hardcodes its items and predates this, so it has its own copy of the same
// markup; this is the widget to reach for, and the one to fold it into whenever
// someone has reason to touch it.
//
// Not `PopupMenu`: that teleports a floating panel to the body and is what a
// CONTEXT menu wants -- it opens at the pointer, anywhere on screen, and closes
// on a pick.  A toolbar menu belongs to its button, opens under it, and is part
// of the bar it sits in.
//
// `items` are `{label, icon, glyph, hotkey, disabled}`, or
// `{type: 'separator'}` -- `icon` a fa- class and `glyph` a character where the
// thing has one of its own (a bar transform is `±y`, and no icon says that).
// What a pick MEANS is the caller's: the item comes back as it went in, so an
// entry carries whatever the handler needs to act on it.
//
// The `button` slot replaces what the button shows, where a picture says it
// better than an icon -- the account's avatar.
// The list's own minimum, which is what deciding a side has to measure against
const MIN_W = 180

export default {
  name:  'DropMenu',
  emits: ['select'],


  props: {
    label: {type: String,  default: ''},
    icon:  {type: String,  default: ''},   // a fa- class, in place of a label
    title: {type: String,  default: ''},
    items: {type: Array,   default: () => []},
    // A menu whose button reads as pressed while the thing it controls is on
    on:    {type: Boolean, default: false},
  },


  data() {return {show: false, flip: false}},


  // A menu torn down while open must not leave its listener behind
  unmounted() {this.close()},


  methods: {
    keepWheel,


    open() {
      if (this.show) return
      this.show = true

      // Which side it hangs from.  A menu near the right edge of a toolbar runs
      // off the window otherwise, and a list you have to scroll the page to read
      // is not a menu -- so it is measured once, on the way open, when the button
      // is where it is going to be.
      const r = this.$el.getBoundingClientRect()
      this.flip = window.innerWidth - r.left < MIN_W

      // Armed AFTER this press has finished propagating.  Added synchronously
      // it would hear the very press that opened the menu and shut it again --
      // and the usual fix, stopping the press on the button, is what breaks two
      // menus in one bar: neither would ever hear the other's button and both
      // would stay open.  Guarded, since a menu can be torn down before this
      // runs.
      setTimeout(() => {
        if (this.show)
          this.undismiss = dismissOn(t => this.$el.contains(t),
            () => this.close())
      })
    },


    close() {
      if (!this.show) return
      this.show = false
      this.flip = false
      this.undismiss?.()
      this.undismiss = null
    },


    toggle() {this.show ? this.close() : this.open()},


    // A click anywhere but inside this menu closes it -- including on another
    // menu's button, which is what makes two of them in a bar behave.  Its own
    // button never reaches here: that handler runs first, on the way up, and
    // `toggle` has already removed this listener by then.
    onOut(e) {if (!this.$el.contains(e.target)) this.close()},


    pick(item) {
      if (item.disabled || item.type == 'separator') return
      this.close()
      this.$emit('select', item)
    },
  },
}
</script>


<template lang="pug">
.drop-menu(:class="{open: show, on}")
  button.dm-button(:title="title || label", @click="toggle")
    slot(name="button")
      i.fa(v-if="icon", :class="icon")
      span.dm-label(v-if="label") {{label}}
      span.dm-caret ▾

  .dm-list(ref="list", v-if="show", :class="{flip}", @click.stop,
    @wheel="keepWheel($event, $refs.list)")
    template(v-for="(item, i) in items", :key="i")
      .dm-div(v-if="item.type == 'separator'")
      .dm-item(v-else, :class="{off: item.disabled}", @click="pick(item)")
        i.fa.dm-icon(v-if="item.icon", :class="item.icon")
        span.dm-icon.dm-glyph(v-else-if="item.glyph") {{item.glyph}}
        label {{item.label}}
        .dm-key(v-if="item.hotkey") {{item.hotkey}}
</template>


<style lang="stylus">
.drop-menu
  position relative
  flex none

  // No chrome.  A menu is a NAME you press, the way an application's menu bar
  // reads: a border and a fill around one makes it look like a control that
  // does something on its own, and a bar of them looks like a row of buttons
  // that happen to open things.
  .dm-button
    display flex
    align-items center
    gap 4px
    background none
    color #ccc
    border none
    padding 3px 6px
    font-size 13px
    cursor pointer

    &:hover
      color #fff

  &.open .dm-button, &.on .dm-button
    color #9ef

  .dm-caret
    font-size 9px
    opacity 0.7

  .dm-list
    position absolute
    top 100%
    left 0

    // Hung from the right where there is no room to the left of the window's
    // edge (see open)
    &.flip
      left auto
      right 0
    margin-top 2px
    background #2e2e2e
    border 1px solid #3a3a3a
    border-radius 4px
    min-width 180px
    max-height 60vh
    overflow-y auto
    box-shadow 0 4px 12px rgba(0, 0, 0, 0.5)
    z-index 1000
    cursor default

  .dm-item
    display flex
    align-items center
    gap 0.5em
    padding 6px 14px
    cursor pointer
    white-space nowrap

    &:hover
      background #666

    &.off
      opacity 0.4
      cursor default

      &:hover
        background none

    label
      flex 1
      cursor inherit

  .dm-icon
    width 1.2em
    flex none
    text-align center

  // A transform's own mark, where an icon would say less: the glyph IS the name
  // of the thing (see ui/barTools.js).  Wider than an icon's column because a
  // glyph may be a WORD -- `even` is four characters, and one that overflows its
  // column pushes into the label beside it.
  .dm-glyph
    width 2.8em
    color #9ef
    font-size 10px
    text-align right

  .dm-key
    font-size 80%
    color #888

  .dm-div
    height 1px
    background #3a3a3a
    margin 4px 0
</style>
