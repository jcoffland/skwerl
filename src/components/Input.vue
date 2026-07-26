<script>
export default {
  name: 'Input',
  emits: ['update:modelValue', 'change'],


  props: {
    modelValue:  {},
    immediate:   {type: Boolean, default: false},
    disabled:    {type: Boolean, default: false},
    format:      {type: String,  default: 'null'},
    placeholder: {type: String,  default: ''},
  },


  watch: {
    modelValue(value) {this.value = this.fmt(value)},
  },


  computed: {
    formatter() {return this.$fmts[this.format]},
    // Blank is "nothing entered", not an error -- committing it is rejected
    isValid()   {return !this.value || this.valid(this.value)},
  },


  data() {return {value: ''}},


  mounted() {this.value = this.fmt(this.modelValue)},


  methods: {
    focus()      {this.$el.focus()},
    valid(value) {return this.formatter.valid(value)},
    parse(s)     {return this.formatter.parse(s)},


    // No value shows as blank (the placeholder), not as a formatted zero
    fmt(value) {return value == null ? '' : this.formatter.format(value)},


    commit(value) {
      if (!this.valid(value)) {
        this.$el.value = this.value = this.fmt(this.modelValue)
        return
      }

      value = this.parse(value)
      if (value != this.modelValue) {
        this.$emit('update:modelValue', value)
        this.$emit('change', value)
      }

      this.$el.value = this.fmt(value)
    },


    onInput(e) {
      if (!this.immediate || !this.valid(e.target.value)) return

      const value = this.parse(e.target.value)
      if (value != this.modelValue)
        this.$emit('update:modelValue', value)
    },


    onChange(e) {this.commit(e.target.value)},
    onBlur(e) {this.commit(this.value)},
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
