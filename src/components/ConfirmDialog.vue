<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Dialog from './Dialog.vue'


// Small question dialog.  open() resolves with the chosen button's name, or
// null if it was dismissed.
export default {
  name:       'ConfirmDialog',
  components: {Dialog},


  data() {
    return {title: '', message: '', buttons: [], choice: null}
  },


  methods: {
    async open({title, message, buttons}) {
      this.title   = title
      this.message = message
      this.buttons = buttons
      this.choice  = null

      await this.$refs.dialog.open()

      return this.choice
    },


    pick(name) {
      this.choice = name
      this.$refs.dialog.close()
    },
  },
}
</script>


<template lang="pug">
Dialog.confirm-dialog(ref="dialog", icon="question-circle", :title="title")
  .confirm-message {{message}}

  template(#footer)
    button(v-for="b in buttons", :key="b.name",
      :class="b.accept ? 'accept-button' : 'cancel-button'",
      @click="pick(b.name)") {{b.label}}
</template>


<style lang="stylus">
.confirm-dialog
  max-width 420px

  .dialog-content
    padding 20px

  .confirm-message
    color #ddd
</style>
