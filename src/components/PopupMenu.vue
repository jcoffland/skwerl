<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Popup from './Popup.vue'
import Icon  from '../ui/Icon.vue'
import {isPrimary} from '../ui/pointer.js'


// Room a flyout needs on the right before it opens leftward instead
const SUB_W = 160


export default {
  name: 'PopupMenu',
  components: {Icon, Popup},


  props: {
    label: {type: String},
    menu:  {type: Array}
  },

  // Declared, so a host that binds the wrong name gets a warning rather than a
  // menu whose every command does nothing: the wave editor bound `pick`, which
  // nothing emits, and it fell through as an attribute (Joseph, 2026-09-22).
  emits: ['select'],


  // `sub` is the index of the open flyout.  It is positioned against the row it
  // belongs to and lives OUTSIDE the scrolling list, which would clip it.
  data() {return {sub: null, subPos: {x: 0, y: 0}, flip: false}},


  computed: {
    subItems() {return this.menu?.[this.sub]?.items ?? []},


    subStyle() {
      return {
        left:      `${this.subPos.x}px`,
        top:       `${this.subPos.y}px`,
        transform: this.flip ? 'translateX(-100%)' : undefined,
      }
    },
  },


  methods: {
    async open(e) {
      this.sub = null
      return this.$refs.popup.open(e)
    },


    close() {
      this.sub = null
      this.$refs.popup.close()
    },


    // For a host whose own keys would otherwise answer first (see MediaGallery)
    isOpen() {return !!this.$refs.popup?.isOpen},


    // Hovering a row with children opens them beside it -- flipped when there is
    // no room on the right, lifted back up when a long list runs off the bottom.
    // Any other row closes whatever was open.
    enter(item, i, e) {
      if (!item.items) return this.sub = null

      const r = e.currentTarget.getBoundingClientRect()

      this.flip   = window.innerWidth < r.right + SUB_W
      this.subPos = {x: this.flip ? r.left : r.right, y: r.top - 4}
      this.sub    = i

      this.$nextTick(() => {
        const el = this.$refs.sub
        if (!el) return

        const h = el.getBoundingClientRect().height
        const y = Math.max(0, Math.min(this.subPos.y, window.innerHeight - h))
        if (y != this.subPos.y) this.subPos = {...this.subPos, y}
      })
    },


    // A row commits on the LEFT button only.  It fires on press rather than on
    // click so a menu feels immediate, and that is exactly why the button has
    // to be tested: without it a right-press committed whatever it landed on,
    // which is the gesture people use to dismiss a menu.
    onPick(item, e)   {if (isPrimary(e)) this.pick(item)},
    onSelect(item, e) {if (isPrimary(e)) this.select(item)},


    // A row with children is only a way in to them
    pick(item) {if (!item.items) this.select(item)},


    // A dead row is inert rather than absent: what it would do is still part of
    // the menu, it just cannot be done right now (see Grid.canvasMenu)
    select(item) {
      if (item.disabled) return

      this.close()
      this.$emit('select', item)
    }
  }
}
</script>


<template lang="pug">
Popup.popup-menu(ref="popup")
  .menu-title(v-if="label") {{label}}

  .pm-list
    template(v-for="(item, i) in menu")
      .separator(v-if="item.type == 'separator'")
      .menu-item(v-else, :class="{open: sub == i, off: item.disabled}",
          @pointerenter="enter(item, i, $event)",
          @pointerdown.stop="onPick(item, $event)")
        CheckIcon.icon(v-if="item.type == 'check' && item.active")
        Icon.icon(v-else-if="item.icon", :ui="item")
        label {{item.label}}
        span.pm-key(v-if="item.key") {{item.key}}
        span.pm-arrow(v-if="item.items") ▸

  .pm-list.pm-sub(v-if="subItems.length", ref="sub", :style="subStyle")
    .menu-item(v-for="child in subItems", :key="child.label",
        :class="{off: child.disabled}",
        @pointerdown.stop="onSelect(child, $event)")
      Icon.icon(v-if="child.icon", :ui="child")
      label {{child.label}}
</template>


<style lang="stylus">
.popup-menu
  padding 4px 0
  list-style none
  color #bbb

  .menu-title
    font-family 'Courier New', monospace
    text-transform uppercase
    color #5ccacb

  // Long lists scroll rather than running off the screen
  .pm-list
    max-height 60vh
    overflow-y auto

  .pm-sub
    position fixed
    z-index 1
    padding 4px 0
    background #2d2d2d
    border 1px solid #3d3d3d
    box-shadow 0 4px 12px rgba(#000, 0.5)

  .separator
    border-bottom 1px solid #bbb

  .menu-item, .menu-title
    display flex
    align-items center
    padding 4px 8px
    font-size 13px

  // Out of flow, in the gutter the label's margin leaves for it.  Sized here:
  // a lucide icon defaults to 24px, which is wider than that gutter and runs
  // into the text.
  .icon
    position absolute
    width 12px
    height 12px

  .menu-item
    cursor pointer

    &:hover, &.open
      color #222
      background #888

    &.off
      opacity 0.4
      cursor default

      &:hover
        color inherit
        background none

    > label
      flex 1
      margin-left 16px

    // The key that does the same, dimmed at the right
    .pm-key
      margin-left 16px
      font-size 11px
      opacity 0.6

    .pm-arrow
      margin-left 8px
      font-size 10px
      opacity 0.7
</style>
