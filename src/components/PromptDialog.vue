<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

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
//
// One that passes `color` gets a colour as well -- a chooser, and `palette`
// under it as swatches, with a first one for none -- and `color` in what comes
// back: a '#rrggbb', or null for none.  '' asks with none chosen.  With a
// `label` of '' as well, there is no text at all: a colour for several lanes
// has no one name to ask for.
//
// One that passes `number` -- {label, value, min, max} -- gets a whole number
// on a slider as well, and `number` in what comes back: a lane's voices.
export default {
  name:       'PromptDialog',
  components: {Dialog},


  data() {
    return {title: '', label: '', placeholder: '', value: '', accepted: false,
      // An optional tick beside the field, for a question that has one of
      // those: its label, or '' for no box at all (see open)
      check: '', checked: false,
      // ...and a colour, for one that asks for that: null for no field at all
      color: null, palette: [],
      // ...and a whole number: its {label, min, max}, or null for none
      number: null, count: 0}
  },


  computed: {
    valid() {return !this.label || !!this.value.trim()},
  },


  methods: {
    async open({title, label = 'Name', value = '', placeholder = '',
      check = '', checked = false, color = null, palette = [], number = null}) {
      this.title       = title
      this.label       = label
      this.placeholder = placeholder
      this.value       = value
      this.check       = check
      this.checked     = checked
      this.color       = color
      this.palette     = palette
      this.number      = number
      this.count       = number?.value ?? 0
      this.accepted    = false

      // Focused after the dialog is up, and the text selected so typing
      // replaces the suggestion rather than appending to it
      this.$nextTick(() => this.$refs.input?.select())

      await this.$refs.dialog.open()

      if (!this.accepted || !this.valid) return null

      // The text alone where there is nothing else, so every existing caller
      // reads the same as it always did
      const text = this.value.trim()
      if (!this.check && this.color == null && !this.number) return text

      return {value: text, checked: this.checked, color: this.color || null,
        number: this.count}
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
  .setting-group(v-if="label")
    label {{label}}
    input(ref="input", type="text", v-model="value", spellcheck="false",
      :placeholder="placeholder", @keyup.enter="close(true)")

  .setting-group(v-if="check")
    label {{check}}
    input(type="checkbox", v-model="checked")

  .setting-group(v-if="number")
    label {{number.label}}
    .prompt-number
      input(type="range", v-model.number="count", :min="number.min",
        :max="number.max", step="1")
      span {{count}}

  template(v-if="color != null")
    .setting-group
      label Color
      input(type="color", :value="color || '#000000'",
        @input="color = $event.target.value")

    .prompt-swatches
      .swatch.none(:class="{on: !color}", title="No color", @click="color = ''")
      .swatch(v-for="c in palette", :key="c", :title="c",
        :class="{on: color.toLowerCase() == c.toLowerCase()}",
        :style="{background: c}", @click="color = c")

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

    input[type=color]
      justify-self start
      width 48px
      height 24px
      padding 1px

    // Same accent the rest of the settings use (see FaceEditor.fe-check)
    input[type=checkbox]
      justify-self start
      margin 0
      padding 0
      border none
      accent-color #cf0f76

  .prompt-number
    display flex
    align-items center
    gap 8px

    input
      flex 1
      padding 0
      border none
      background none
      accent-color #cf0f76

    span
      min-width 2em
      text-align right
      color #e0e0e0

  // Under the chooser, the width of both columns
  .prompt-swatches
    grid-column 1 / -1
    display flex
    flex-wrap wrap
    gap 4px

    .swatch
      width 18px
      height 18px
      border 1px solid #3a3a3a
      border-radius 3px
      cursor pointer

      &.on
        outline 2px solid #e0e0e0
        outline-offset 1px

      // None: a slash through an empty box
      &.none
        background linear-gradient(to top right, transparent 45%, #c44 45%,
          #c44 55%, transparent 55%)
</style>
