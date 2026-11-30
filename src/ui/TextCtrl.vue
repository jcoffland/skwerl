<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import editHost from './editHost.js'
import Patch    from '../engine/Patch.js'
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

    // Greyed where any path in `dim` names something true: a lane switched
    // off, or its group
    dim() {
      return !!this.ui.dim?.some(at => elValue(this.comp, {data: at}))
    },

    // ...or the text ITSELF, where the element's path goes all the way to it: a
    // lane is named at `lanes[slot].name` rather than out of a list of names.
    // Indexed like a list, that read one letter of it -- every named lane's
    // face said "K" for "Kick" (Joseph, 2026-09-23).
    text() {
      const v = this.list
      return typeof v == 'string' ? v : v[this.index] ?? ''
    },


    // What this strip is wired to, where it has not been named by hand.  The
    // same rule a Lanes lane is named by in its editor: they are one shape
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
    // The entry that changed, the list grown to reach it and trailing blanks
    // dropped -- laid down whole where there is none yet.  Or the text itself,
    // where the element's path goes all the way to it (see `text`).
    commit(e) {
      const text = e.target.value.trim()
      if (text == this.text) return

      const path = elListPath(this.comp, this.ui)
      if (typeof this.list == 'string')
        return this.hostEditAt(path, text, this.list, 'name')

      const next = [...this.list]
      next[this.index] = text
      while (next.length && !next[next.length - 1]) next.pop()

      this.hostEdit(Patch.diff(path, this.list.length ? this.list : undefined,
        next), [['set', path, [...this.list]]], 'name')
    },
  }
}
</script>


<template lang="pug">
//- `readonly`: a LABEL, not a field.  The name is typed in the editor that owns
//- the strip, and the face only says what it is -- so the two sources of that
//- name have to read the same, which a placeholder cannot do (see the style,
//- and audio/Lanes.js).
//- Two spans: the outer one centres the block in the box, the inner one is what
//- wraps and clamps.  One element cannot do both -- the clamp needs
//- `-webkit-box`, which is not a flex container.
span.text-ctrl.text-read(v-if="ui.readonly",
  :class="{'text-over': ui.overlay, 'text-dim': dim}",
  :style="{fontSize: ui.fontSize}")
  span.text-clamp {{text || hint}}

input.text-ctrl(v-else, :value="text", :placeholder="hint",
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

  // A borrowed name reads like a typed one (see `text-read`)
  &::placeholder
    color inherit

  &:focus
    border-color #4a9eff
    color #fff

  // ONE colour whatever the name came from.  Drawn as a placeholder, a name
  // borrowed from what the lane drives came out dimmer than a typed one -- so
  // a named lane read as an unnamed one, which is the opposite of what the
  // borrowing is for (Joseph, 2026-09-20).  No field either: nothing is typed
  // here, and the press belongs to the face under it.
  &.text-read
    display flex
    align-items center
    justify-content flex-start
    text-align left
    background none
    border none
    overflow hidden
    cursor default
    user-select none
    pointer-events none

    // Wrapped, then cut with an ellipsis where it still does not fit.  Two
    // lines is what the box holds at the size the element is laid out at (a
    // lane's name field is 0.3 of a cell, and the font does not scale with the
    // grid's zoom the way the box does).  `anywhere` is for the single word
    // longer than the column: without it a long name pushes out of its box
    // instead of being cut.
    .text-clamp
      display -webkit-box
      -webkit-box-orient vertical
      -webkit-line-clamp 2
      line-clamp 2
      line-height 1.2
      overflow hidden
      white-space normal
      overflow-wrap anywhere
      min-width 0

    // A label laid OVER something -- a lane's name on its own plot.  White, to
    // read against whatever is drawn under it, with a shadow for where that is
    // a bright waveform; one line in the top corner, so it covers as little of
    // the plot as a name can.
    //
    // One line is a plain ellipsis, not the clamp above: a clamped box sizes
    // itself to its narrowest break, and with a break allowed anywhere that is
    // one letter -- the label read "K" in a box four hundred pixels wide.
    &.text-over
      align-items flex-start
      color #fff
      text-shadow 0 0 2px #000, 0 0 2px #000

    &.text-dim
      opacity 0.4

      .text-clamp
        display block
        flex 1
        white-space nowrap
        text-overflow ellipsis
</style>
