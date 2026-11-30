<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import {NOTE_NAMES} from '../engine/note.js'
import {CUSTOM, BYPASS, noteFlags, bypassFlags} from '../algo/quantize.js'
import {elValue, elDataPath} from '../components/uiElement.js'
import elemLeaf from './elemLeaf.js'
import editHost from './editHost.js'

// Where the twelve keys sit, in white-key widths.  The whites run left to
// right; each black one straddles the boundary its `x` names, which is what
// leaves the gap between E-F and B-C.
const WHITE = [0, 2, 4, 5, 7, 9, 11]
const BLACK = [[1, 1], [3, 2], [6, 4], [8, 5], [10, 6]]

const KEY_W   = 100 / WHITE.length
const BLACK_W = KEY_W * 0.7

// Where a click takes each state, indexed by it: in the scale -> out of it ->
// bypassed.  Removing a degree is what a key is mostly for, so that stays the
// first click and the third state sits behind it.
const NEXT = [BYPASS, 0, 1]


// The twelve keys of a Note Quantize, laid out like a keyboard: which degrees
// of the scale sound.  The flags are held against the root rather than as pitch
// classes, so the lit keys rotate as the root moves -- see algo/quantize.js.
//
// A named scale keeps no flags of its own, so turning a key off is what makes
// the set custom, and it starts from whatever that scale was showing.  One undo
// block covers both halves of that.
//
// A face whose component has something to bypass says `bypass` and gets the
// third state on every key (see AutoTune): in the scale, but left alone once a
// pitch lands there.  Everything reading the flags sees it as in the scale, so
// a face that does not ask never shows one.
export default {
  name:   'NoteMask',
  mixins: [elemLeaf, editHost],


  props: {
    compID: {type: String},
    port:   {type: String},
    comp:   {type: Object},
    ui:     {type: Object, default: {}},
  },


  computed: {
    // The scale and root are the COMPONENT's, not this element's, so they are
    // read off the leaf, which is what works on a compound face too (see
    // elemLeaf).  Defaulting to CUSTOM where they cannot be found draws the
    // stored flags -- a plausible-looking lie about one in a named scale.
    scale() {return this.leaf.inputs?.scale?.value ?? CUSTOM},
    data()  {return elValue(this.comp, this.ui)},
    flags() {return noteFlags(this.scale, this.data?.notes)},

    // A degree's state: 0 out of the scale, 1 in it, BYPASS in it and left
    // uncorrected.  Both halves come from algo/quantize.js, so a key shows
    // exactly what the audio node reads.
    states() {
      const byp = bypassFlags(this.scale, this.data?.notes)
      return this.flags.map((on, d) => on ? (byp[d] ? BYPASS : 1) : 0)
    },

    root() {
      const v = Math.round(this.leaf.inputs?.root?.value || 0)
      return ((v % 12) + 12) % 12
    },

    white() {
      return WHITE.map((pc, i) =>
        ({...this.key(pc), left: i * KEY_W, width: KEY_W}))
    },

    black() {
      return BLACK.map(([pc, x]) =>
        ({...this.key(pc), left: x * KEY_W - BLACK_W / 2, width: BLACK_W}))
    },
  },


  methods: {
    // A key is an absolute pitch class; its degree is where that falls against
    // the root
    key(pc) {
      const d     = (pc - this.root + 12) % 12
      const state = this.states[d]
      const name  = NOTE_NAMES[pc]

      return {pc, d, state, isRoot: !d, name,
        hint: state == BYPASS ? `${name} bypassed` : name}
    },


    style(k) {return {left: k.left + '%', width: k.width + '%'}},


    // A project written before this component had a data subtree cannot be
    // patched inside one that is not there (see VoiceSpread)
    edit(notes) {
      const at      = elDataPath(this.comp, this.ui)
      const patch   = [['set', [...at, 'notes'], notes]]
      const inverse = [['set', [...at, 'notes'], this.data?.notes ?? null]]

      if (!this.data) {
        patch.unshift(['set', at, {}])
        inverse.push(['del', at])
      }

      this.hostEdit(patch, inverse, 'set notes')
    },


    onToggle(k) {
      const notes = this.states.slice()
      notes[k.d]  = this.ui.bypass ? NEXT[k.state] : (k.state ? 0 : 1)

      this.$root.command('begin-block', 'set notes')

      // Editing the keys is what makes the set custom: the named scales answer
      // from their own degrees and would go on ignoring these.  `scale` is a
      // sibling of what this element drives, and on a compound face it has no
      // name of its own at all (see elemLeaf.setSib).
      if (this.scale != CUSTOM) this.setSib('scale', CUSTOM, this.scale)

      this.edit(notes)
      this.$root.command('end-block')
    },
  },
}
</script>


<template lang="pug">
//- The keys inherit their label size, so a face that lays this out small can
//- say so (see ValueDisplay); absent, the stylesheet's own size stands
.note-mask(:style="{fontSize: ui.fontSize}")
  .key-row.black
    .key(v-for="k in black", :key="k.pc", :style="style(k)", :title="k.hint",
      :class="{on: k.state, byp: k.state == 2, root: k.isRoot}",
      @pointerdown.stop, @click.stop="onToggle(k)") {{k.name}}

  .key-row.white
    .key(v-for="k in white", :key="k.pc", :style="style(k)", :title="k.hint",
      :class="{on: k.state, byp: k.state == 2, root: k.isRoot}",
      @pointerdown.stop, @click.stop="onToggle(k)") {{k.name}}
</template>


<style lang="stylus" scoped>
$on   = #4a9eff
$byp  = #e8a33d
$root = var(--key-root)

.note-mask
  display flex
  flex-direction column
  // `.ui-view > *` centres every face element; a row holds nothing but
  // absolutely positioned keys, so centred is a row no wider than nothing
  align-items stretch
  width 100%
  height 100%
  gap 2px
  padding 2px
  font-size 8pt
  user-select none
  pointer-events auto

  .key-row
    position relative
    flex 1

  .key
    position absolute
    top 0
    bottom 0
    display flex
    align-items center
    justify-content center
    border 1px solid #3d3d3d
    border-radius 2px
    color #888
    cursor pointer
    overflow hidden

    &:hover
      border-color #777

    &.root
      border-color $root

  .white .key
    background #2e2e2e

    &.on
      background $on
      color #08182b

    &.byp
      background $byp

  .black .key
    background #1a1a1a

    &.on
      background darken($on, 25%)
      color #08182b

    &.byp
      background darken($byp, 25%)
</style>
