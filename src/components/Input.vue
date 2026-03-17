<script>
export default {
  name: 'Input',
  emits: ['update:modelValue', 'change'],


  props: {
    modelValue: {},
    immediate:  {type: Boolean, default: false},
    disabled:   {type: Boolean, default: false},
    format:     {type: String,  default: 'null'},
    pattern:    {type: String,  default: '.*'},
  },


  watch: {
    modelValue(value) {this.value = this.fmt(value)},
  },


  computed: {
    pat()       {return new RegExp(`^\\s*${this.pattern}\\s*$`, 'i')},
    valid()     {return this.pat.test(this.value)},
    formatter() {return this.$fmts[this.format]},
  },


  data() {return {value: ''}},


  mounted() {this.value = this.fmt(this.modelValue)},


  methods: {
    focus() {this.$el.focus()},


    fmt(value) {return this.formatter.format(value)},
    parse(s) {return this.formatter.parse(s)},


    commit(value) {
      if (!this.pat.test(value)) {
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
      if (!this.immediate || !this.pat.test(e.target.value)) return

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
input.input(:value="value", @change="onChange", @input="onInput",
  @blur="onBlur", :disabled="disabled", :pattern="pattern")
</template>

<style lang="stylus" scoped>
.input
  background #111
  color #5ccacb
  border none
  outline none
  padding 4px
  text-align right
</style>
