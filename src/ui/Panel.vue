<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
// A filled area on a face, for setting one part of a component apart from the
// rest -- a console's master strip from its channels.  Draws nothing but a
// background, takes no pointer, and binds nothing, so it is only ever what it
// looks like.  Put it before what sits on it: a face draws in order.
//
// It BLURS its backdrop, and that is what makes the draw order visible.  A
// panel behind its group -- the usual place -- has only the face under it and
// blurs nothing you can see; the same panel in front frosts the controls it is
// covering, so "this is over them" is something you can look at instead of
// something you have to work out.  Which matters in the face editor, where a
// panel in front also swallows the presses that would select what is under it,
// and where two panels used to look identical either way round.
export default {
  name: 'Panel',

  props: {
    ui: {type: Object, default: {}},
  },


  computed: {
    style() {
      return {
        background:   this.ui.color  ?? 'rgba(255, 255, 255, 0.06)',
        borderRadius: `${this.ui.radius ?? 3}px`,
        border:       this.ui.border ? `1px solid ${this.ui.border}` : undefined,
      }
    },
  }
}
</script>


<template lang="pug">
.ui-panel(:style="style")
</template>


<style lang="stylus" scoped>
.ui-panel
  width 100%
  height 100%
  pointer-events none
  backdrop-filter blur(2.5px)
</style>
