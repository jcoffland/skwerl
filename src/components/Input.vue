<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
export default {
  name: 'Input',
  emits: ['update:modelValue', 'change'],


  props: {
    modelValue:  {},
    immediate:   {type: Boolean, default: false},
    // Blank is a value: "nothing set", committed as undefined.  Off, an empty
    // box is a typo and the field snaps back to what it held -- which is right
    // for a number that must be one, and wrong for a face element's `top`,
    // where clearing it is how the element is anchored to the bottom instead.
    optional:    {type: Boolean, default: false},
    disabled:    {type: Boolean, default: false},
    // A block that WRAPS rather than one line that scrolls, for a field whose
    // whole value has to be readable -- a lane's name (see LanesEditor).
    // Enter still commits, so a name never gains a newline; the wrap is soft.
    multiline:   {type: Boolean, default: false},
    format:      {type: String,  default: 'null'},
    placeholder: {type: String,  default: ''},
    // What a typed value becomes before it is committed -- a number held to
    // its range -- so the box shows what was actually set
    limit:       {type: Function},
  },


  watch: {
    modelValue(value) {
      this.value = this.fmt(value)
      this.committed = value
      this.show()
    },
  },


  computed: {
    formatter() {return this.$fmts[this.format]},
    // Blank is "nothing entered", not an error -- committing it is rejected
    isValid()   {return !this.value || this.valid(this.value)},
  },


  // `committed` is the last value handed to the parent, which is NOT
  // `modelValue` while an edit is still on its way back through the graph.
  // `dirty` is "there are keystrokes in the box that nobody has been told
  // about yet" -- see show().
  data() {return {value: '', committed: undefined, dirty: false}},


  mounted() {
    this.value     = this.fmt(this.modelValue)
    this.committed = this.modelValue
    this.show()
  },


  methods: {
    focus()      {this.$el.focus()},
    valid(value) {return this.formatter.valid(value)},
    parse(s)     {return this.formatter.parse(s)},


    // No value shows as blank (the placeholder), not as a formatted zero
    fmt(value) {return value == null ? '' : this.formatter.format(value)},


    // The box is written here rather than bound to `value`, because Vue
    // re-patches an element's `value` prop on EVERY update, changed or not
    // (runtime-core: `next !== prev || key === 'value'`).  A bound one is
    // therefore wiped by any re-render above it -- and while the transport
    // runs that is every frame, so a field on a toolbar could not be typed
    // into at all.
    //
    // Never over uncommitted keystrokes: what is being typed outranks what the
    // model says until it is committed or abandoned.  Only that, not focus --
    // a field merely sitting focused must still follow the value, or the blur
    // that ends it would commit a stale copy over the newer one.
    show() {
      if (!this.dirty && this.$el) this.$el.value = this.value
    },


    commit(raw) {
      this.dirty = false                   // said, or about to be put back

      if (!(this.optional && raw === '') && !this.valid(raw)) {
        this.$el.value = this.value = this.fmt(this.modelValue)
        return
      }

      // Blank is "nothing entered": it clears rather than parsing to a value
      // (only where the formatter accepts it -- see valid() above)
      let value = raw === '' ? undefined : this.parse(raw)
      if (value != undefined && this.limit) value = this.limit(value)

      // Committing compares against what was last sent, not against modelValue:
      // a change that round-trips through the graph comes back asynchronously,
      // and `change` fires before `blur`, so the blur would otherwise re-send
      // the value -- or, reading the stale copy, undo the edit entirely.
      if (value !== this.committed) {
        this.committed = value
        this.$emit('update:modelValue', value)
        this.$emit('change', value)
      }

      this.$el.value = this.value = this.fmt(value)
    },


    onInput(e) {
      this.dirty = true
      if (!this.immediate || !this.valid(e.target.value)) return

      const value = this.parse(e.target.value)
      if (value !== this.committed) {
        this.committed = value
        this.$emit('update:modelValue', value)
      }
    },


    onChange(e) {this.commit(e.target.value)},
    onBlur(e) {this.commit(e.target.value)},
  }
}
</script>

<template lang="pug">
//- No `:value` -- the box is written by show(), which says why.
  Two branches rather than one tag chosen in an attribute: the single-line
  field keeps its native Enter, which is what fires its `change`, where the
  block one has to be stopped from taking a newline instead.
textarea.input.wrap(v-if="multiline", :placeholder="placeholder",
  :disabled="disabled", :class="{valid: isValid}", @change="onChange",
  @input="onInput", @blur="onBlur",
  @keydown.enter.prevent="$event.target.blur()")
input.input(v-else, :placeholder="placeholder", @change="onChange",
  @input="onInput", @blur="onBlur", :disabled="disabled",
  :class="{valid: isValid}")
</template>

<style lang="stylus">
.input
  background #141414
  color #5ccacb
  border 1px solid rgba(#000, 0)
  outline none
  padding 4px
  text-align right
  user-select text
  pointer-events auto

  //- Grows to its content instead of scrolling it out of sight
  &.wrap
    resize none
    overflow hidden
    white-space pre-wrap
    word-break break-word
    text-align left
    field-sizing content

  &:not(.valid)
    border 1px solid #ff4444
    background #2a1111
</style>
