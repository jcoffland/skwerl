<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import {ctrlKey} from './pointer.js'


// The frame a face draws around what it plays: a row over it of `[<] [>] #/n`
// and the folder, and a row under it naming what is loaded.  One for every
// such face, so they read alike (see docs/Face_Banks.md).
//
// `#/n` is the bank on show, which the arrows change.  What the face draws and
// names is the bank PLAYING, marked ▶ where a wired `bank` input plays another.
// `bare` -- in a panel, whose toolbar has all of this -- is the picture alone.
export default {
  name:  'FaceFrame',
  emits: ['bank', 'open'],

  props: {
    count:   {type: Number, default: 1},
    shown:   {type: Number, default: 0},    // the bank on show...
    playing: {type: Number, default: -1},   // ...and playing, -1 for that one
    name:    {type: String, default: ''},
    browse:  {type: String, default: ''},   // the folder's title, '' for none
    bare:    {type: Boolean, default: false},
  },


  computed: {
    other() {return 0 <= this.playing && this.playing != this.shown},
  },


  methods: {
    // Ctrl is the grid's copy drag: leave the press alone so it gets there.
    // Letting it through is enough -- the grid captures the pointer, so the
    // click never lands on a button either.
    onDown(e) {if (!ctrlKey(e)) e.stopPropagation()},
  },
}
</script>


<template lang="pug">
.face-frame
  .ff-row.ff-top(v-if="!bare", @pointerdown="onDown")
    button(@click.stop="$emit('bank', shown - 1)", :disabled="shown <= 0",
      title="Previous bank") ‹
    button(@click.stop="$emit('bank', shown + 1)",
      :disabled="count - 1 <= shown", title="Next bank") ›
    span {{shown + 1}}/{{count}}
    span.ff-play(v-if="other", title="The bank playing") ▶{{playing + 1}}
    i.fa.fa-folder-open(v-if="browse", :title="browse",
      @click.stop="$emit('open')")
  .ff-mid
    slot
  .ff-row.ff-name(v-if="!bare") {{name || '—'}}
</template>


<style lang="stylus">
.face-frame
  display flex
  flex-direction column
  width 100%
  height 100%
  min-width 0
  min-height 0
  background var(--face)
  color var(--face-name)
  font-family monospace
  font-size 10px

  .ff-row
    flex none
    display flex
    align-items center
    gap 4px
    height 14px
    padding 0 3px
    white-space nowrap
    overflow hidden

  .ff-top
    button
      padding 0 4px
      font-size 10px
      line-height 11px
      background none
      color var(--face-tool)
      border 1px solid #345
      border-radius 2px
      cursor pointer

      &:disabled
        opacity 0.3
        cursor default

      &:hover:not(:disabled)
        color var(--face-tool-hot)

    i
      margin-left auto
      color var(--face-tool)
      cursor pointer

      &:hover
        color var(--face-tool-hot)

  .ff-play
    color var(--face-tool)

  .ff-mid
    position relative
    flex 1
    min-height 0
    display flex

    > *
      flex 1
      min-width 0
      min-height 0

  .ff-name
    display block
    line-height 14px
    text-overflow ellipsis
</style>
