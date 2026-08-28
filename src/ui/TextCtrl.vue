<script>
import {elValue, elListPath} from '../components/uiElement.js'


// An editable line of text on a face, for naming a thing the component holds --
// a console's strips.  The element says where it lives: `data` is the key in
// config.data and `index` which entry of it, so one element kind serves a list.
//
// The grid captures the pointer, so the press has to be kept for the field to
// take focus (as Comment.vue does).  Edits go through the undoable `edit`
// command, so a name is persisted with the project and undone like anything
// else.
export default {
  name: 'TextCtrl',
  ctrl:      true,

  props: {
    compID: {type: String},
    port:   {type: String},
    comp:   {type: Object},
    ui:     {type: Object, default: {}},
  },


  computed: {
    // The list itself, which is the element's own path without its entry index
    list()  {return elValue(this.comp, {...this.ui, index: undefined}) ?? []},
    index() {return this.ui.index ?? 0},
    text()  {return this.list[this.index] ?? ''},
  },


  methods: {
    // Whole-array writes, as every other list in config.data is edited: the
    // entry may not exist yet, and a patch on a missing index has nothing to
    // invert.
    commit(e) {
      const text = e.target.value.trim()
      if (text == this.text) return

      const path = elListPath(this.comp, this.ui)
      const next = [...this.list]
      next[this.index] = text
      while (next.length && !next[next.length - 1]) next.pop()

      this.$root.command('edit', {id: this.compID, port: this.port,
        desc:    'name',
        patch:   [['set', path, next]],
        inverse: [['set', path, [...this.list]]]})
    },
  }
}
</script>


<template lang="pug">
input.text-ctrl(:value="text", :placeholder="ui.placeholder ?? ''",
  spellcheck="false", @pointerdown.stop, @change="commit", @blur="commit",
  @keydown.enter="$event.target.blur()")
</template>


<style lang="stylus">
.text-ctrl
  width 100%
  height 100%
  min-width 0
  background #141414
  color #ccc
  border 1px solid rgba(#000, 0)
  border-radius 2px
  outline none
  padding 0 3px
  font-size 10px
  text-align center
  text-overflow ellipsis
  user-select text
  pointer-events auto

  &::placeholder
    color #555

  &:focus
    border-color #4a9eff
    color #fff
</style>
