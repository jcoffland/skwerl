<script>
import Dialog from './Dialog.vue'


// One line of text, asked for properly.  Replaces window.prompt, which cannot
// be styled, blocks the whole page and is suppressed outright by some browsers.
// Reached from anywhere as `$root.prompt(...)`; resolves with the trimmed text,
// or null if it was dismissed or left empty.
export default {
  name:       'PromptDialog',
  components: {Dialog},


  data() {
    return {title: '', label: '', placeholder: '', value: '', accepted: false}
  },


  computed: {
    valid() {return !!this.value.trim()},
  },


  methods: {
    async open({title, label = 'Name', value = '', placeholder = ''}) {
      this.title       = title
      this.label       = label
      this.placeholder = placeholder
      this.value       = value
      this.accepted    = false

      // Focused after the dialog is up, and the text selected so typing
      // replaces the suggestion rather than appending to it
      this.$nextTick(() => this.$refs.input?.select())

      await this.$refs.dialog.open()

      return this.accepted && this.valid ? this.value.trim() : null
    },


    close(accept = false) {
      if (accept && !this.valid) return
      this.accepted = accept
      this.$refs.dialog.close()
    },
  },
}
</script>


<template lang="pug">
Dialog.prompt-dialog(ref="dialog", icon="pencil", :title="title")
  .setting-group
    label {{label}}
    input(ref="input", type="text", v-model="value", spellcheck="false",
      :placeholder="placeholder", @keyup.enter="close(true)")

  template(#footer)
    button.cancel-button(@click="close(false)")
      .fa.fa-times
      label Cancel

    button.accept-button(:inert="!valid", @click="close(true)")
      .fa.fa-check
      label OK
</template>


<style lang="stylus">
.prompt-dialog
  max-width 420px

  .setting-group
    display flex
    align-items center
    gap 10px

    label
      color #aaa

    input
      flex 1
      background #1a1a1a
      color #e0e0e0
      border 1px solid #3a3a3a
      padding 4px 6px
</style>
