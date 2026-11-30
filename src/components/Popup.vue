<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import {dismissOn} from '../ui/dismiss.js'
import {keepWheel} from '../ui/pointer.js'
export default {
  name: 'Popup',
  inheritAttrs: false,


  data() {
    return {
      isOpen: false,
      top:    0,
      left:   0,
      // Where it is drawn: the body, or the modal dialog it was opened from.
      // A modal draws in the top layer and makes the rest of the page inert,
      // so a menu on the body would open behind it and take no clicks.
      host:   'body',
    }
  },


  computed: {
    style() {
      return {
        top:  `${this.top}px`,
        left: `${this.left}px`,
      }
    }
  },


  methods: {
    keepWheel,


    async open(e, x, y) {
      if (e) e.stopPropagation()

      x = x ?? e.clientX
      y = y ?? e.clientY

      this.host   = e?.target?.closest?.('dialog[open]') ?? 'body'
      this.isOpen = true
      await this.$nextTick()

      const menu = this.$refs.popup.getBoundingClientRect()
      const view = {
        top: 0, left: 0, bottom: window.innerHeight, right: window.innerWidth
      }

      if (view.right  < x + menu.width)  x = view.right - menu.width
      if (view.bottom < y + menu.height) y = view.bottom - menu.height
      if (x < view.left) x = view.left
      if (y < view.top)  y = view.top

      this.left = x
      this.top  = y

      this.undismiss = dismissOn(t => this.$refs.popup?.contains(t),
        () => this.close())
    },


    close() {
      this.isOpen = false
      this.undismiss?.()
      this.undismiss = null
    }
  }
}
</script>


<template lang="pug">
teleport(:to="host")
  .popup(ref="popup", v-show="isOpen", :style="style", v-bind="$attrs",
      @pointerdown.stop, @wheel="keepWheel($event, $refs.popup)")
    slot
</template>


<style lang="stylus">
.popup
  position fixed
  user-select none
  width max-content
  background #2d2d2d
  z-index 1000
  box-shadow 0 4px 12px rgba(#000, 0.5)
</style>
