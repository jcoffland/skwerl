<script>
export default {
  name: 'Popup',
  inheritAttrs: false,


  data() {
    return {
      isOpen: false,
      top:    0,
      left:   0,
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
    async open(e, x, y) {
      if (e) e.stopPropagation()

      x = x ?? e.clientX
      y = y ?? e.clientY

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

      document.addEventListener('click', this.onClick, true)
      document.addEventListener('contextmenu', this.onClick, true)
    },


    close() {
      this.isOpen = false
      document.removeEventListener('click', this.onClick, true)
      document.removeEventListener('contextmenu', this.onClick, true)
    },


    onClick(e) {
      if (!this.$el.contains(e.target)) {
        e.preventDefault()
        e.stopPropagation()
        this.close()
      }
    }
  }
}
</script>


<template lang="pug">
teleport(to="body")
  .popup(ref="popup", v-show="isOpen", :style="style", v-bind="$attrs",
      @pointerdown.stop)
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
