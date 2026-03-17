<script>
export default {
  name: 'Input',
  emits: ['update:modelValue', 'change'],

  props: {
    modelValue: {type: String},
    disabled:   {type: Boolean, default: false},
    pattern:    {type: String,  default: '.*'},
  },


  data() {return {value: ''}},


  methods: {
    focus() {this.$el.focus()},


    onInput(e) {
      const value = e.target.value
      if (value != this.modelValue)
        this.$emit('update:modelValue', value)
    },


    onChange(e) {this.$emit('change', e.target.value)}
  }
}
</script>

<template lang="pug">
input.input(:value="modelValue", @change="onChange", @input="onInput",
  :disabled="disabled", :pattern="pattern", @click.stop, @mousedown.stop)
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
