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
    format:      {type: String,  default: 'null'},
    placeholder: {type: String,  default: ''},
  },


  watch: {
    modelValue(value) {
      this.value = this.fmt(value)
      this.committed = value
    },
  },


  computed: {
    formatter() {return this.$fmts[this.format]},
    // Blank is "nothing entered", not an error -- committing it is rejected
    isValid()   {return !this.value || this.valid(this.value)},
  },


  // `committed` is the last value handed to the parent, which is NOT
  // `modelValue` while an edit is still on its way back through the graph
  data() {return {value: '', committed: undefined}},


  mounted() {
    this.value     = this.fmt(this.modelValue)
    this.committed = this.modelValue
  },


  methods: {
    focus()      {this.$el.focus()},
    valid(value) {return this.formatter.valid(value)},
    parse(s)     {return this.formatter.parse(s)},


    // No value shows as blank (the placeholder), not as a formatted zero
    fmt(value) {return value == null ? '' : this.formatter.format(value)},


    commit(raw) {
      if (!(this.optional && raw === '') && !this.valid(raw)) {
        this.$el.value = this.value = this.fmt(this.modelValue)
        return
      }

      // Blank is "nothing entered": it clears rather than parsing to a value
      // (only where the formatter accepts it -- see valid() above)
      const value = raw === '' ? undefined : this.parse(raw)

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
input.input(:value="value", :placeholder="placeholder", @change="onChange",
  @input="onInput", @blur="onBlur", :disabled="disabled",
  :class="{valid: isValid}")
</template>

<style lang="stylus" scoped>
.input
  background #141414
  color #5ccacb
  border 1px solid rgba(#000, 0)
  outline none
  padding 4px
  text-align right
  user-select text
  pointer-events auto

  &:not(.valid)
    border 1px solid #ff4444
    background #2a1111
</style>
