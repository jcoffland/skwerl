<script>
import editHost from './editHost.js'
import {elValue, elListPath} from '../components/uiElement.js'
import {elComp, stripLabel} from './portDests.js'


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
  mixins:    [editHost],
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


    // What this strip is wired to, where it has not been named by hand.  The
    // same rule an Automation lane is named by in its panel: they are one shape
    // (see stripLabel).
    //
    // Ahead of the element's own `placeholder`, which is the fallback for a
    // strip wired to nothing -- a lane number, and nothing an author wrote is
    // as useful as the name of the thing it drives.  The other way round, the
    // face of an Automation went on showing "1" while its panel named the knob.
    hint() {
      return stripLabel(this.comp, elComp(this.compID, this.ui), this.index) ??
        this.ui.placeholder ?? ''
    },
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

      this.hostEdit([['set', path, next]],
        [['set', path, [...this.list]]], 'name')
    },
  }
}
</script>


<template lang="pug">
input.text-ctrl(:value="text", :placeholder="hint",
  :style="{fontSize: ui.fontSize}",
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
