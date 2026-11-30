<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
export default {
  name: 'Label',
  props: {ui: {type: Object,  default: {}}},


  computed: {
    style() {
      return {
        fontSize:   this.ui.fontSize   ?? '11pt',
        textAlign:  this.ui.align      ?? 'right',
        whiteSpace: this.ui.whiteSpace ?? 'nowrap',
      }
    }
  }
}
</script>


<template lang="pug">
.ui-label(:style="style") {{ui.text}}
</template>


<style lang="stylus" scoped>
.ui-label
  display block
</style>