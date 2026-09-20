<script>
import Dialog from './Dialog.vue'


// One line of text, asked for properly.  Replaces window.prompt, which cannot
// be styled, blocks the whole page and is suppressed outright by some browsers.
// Reached from anywhere as `$root.prompt(...)`; resolves with the trimmed text,
// or null if it was dismissed or left empty.
//
// A caller that passes `check` gets a tick beside the field and `{value,
// checked}` back instead -- for a question with a mode as well as an answer
// ("how long, and stretch it?").  Without it the answer is the bare string it
// always was, so no existing caller changes.
export default {
  name:       'PromptDialog',
  components: {Dialog},


  data() {
    return {title: '', label: '', placeholder: '', value: '', accepted: false,
      // An optional tick beside the field, for a question that has one of
      // those: its label, or '' for no box at all (see open)
      check: '', checked: false}
  },


  computed: {
    valid() {return !!this.value.trim()},
  },


  methods: {
    async open({title, label = 'Name', value = '', placeholder = '',
      check = '', checked = false}) {
      this.title       = title
      this.label       = label
      this.placeholder = placeholder
      this.value       = value
      this.check       = check
      this.checked     = checked
      this.accepted    = false

      // Focused after the dialog is up, and the text selected so typing
      // replaces the suggestion rather than appending to it
      this.$nextTick(() => this.$refs.input?.select())

      await this.$refs.dialog.open()

      if (!this.accepted || !this.valid) return null

      // The text alone where there is no tick, so every existing caller reads
      // the same as it always did
      return this.check
        ? {value: this.value.trim(), checked: this.checked} : this.value.trim()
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

  .setting-group(v-if="check")
    label {{check}}
    input(type="checkbox", v-model="checked")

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

  // One column of labels and one of fields, so a long question does not push
  // its own field out of line with the one above it -- the rows are the grid's,
  // and a group is only there to keep the markup paired (Joseph, 2026-09-20)
  .dialog-content
    display grid
    grid-template-columns max-content 1fr
    align-items center
    gap 8px 10px

  .setting-group
    display contents

    label
      color #aaa

    input
      background #1a1a1a
      color #e0e0e0
      border 1px solid #3a3a3a
      padding 4px 6px

    // Same accent the rest of the settings use (see FaceEditor.fe-check)
    input[type=checkbox]
      justify-self start
      margin 0
      padding 0
      border none
      accent-color #cf0f76
</style>
