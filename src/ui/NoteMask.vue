<script>
import {NOTE_NAMES} from '../engine/note.js'
import {CUSTOM, noteFlags} from '../algo/quantize.js'
import {elData} from '../components/uiElement.js'

// Where the twelve keys sit, in white-key widths.  The whites run left to
// right; each black one straddles the boundary its `x` names, which is what
// leaves the gap between E-F and B-C.
const WHITE = [0, 2, 4, 5, 7, 9, 11]
const BLACK = [[1, 1], [3, 2], [6, 4], [8, 5], [10, 6]]

const KEY_W   = 100 / WHITE.length
const BLACK_W = KEY_W * 0.7


// The twelve keys of a Note Quantize, laid out like a keyboard: which degrees
// of the scale sound.  The flags are held against the root rather than as pitch
// classes, so the lit keys rotate as the root moves -- see algo/quantize.js.
//
// A named scale keeps no flags of its own, so turning a key off is what makes
// the set custom, and it starts from whatever that scale was showing.  One undo
// block covers both halves of that.
export default {
  name: 'NoteMask',


  props: {
    compID: {type: String},
    port:   {type: String},
    comp:   {type: Object},
    ui:     {type: Object, default: {}},
  },


  computed: {
    scale() {return this.comp.inputs?.scale?.value ?? CUSTOM},
    data()  {return elData(this.comp, this.ui)},
    flags() {return noteFlags(this.scale, this.data?.notes)},

    root() {
      const v = Math.round(this.comp.inputs?.root?.value || 0)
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
      const d = (pc - this.root + 12) % 12
      return {pc, d, on: this.flags[d], isRoot: !d, name: NOTE_NAMES[pc]}
    },


    style(k) {return {left: k.left + '%', width: k.width + '%'}},


    // A project written before this component had a data subtree cannot be
    // patched inside one that is not there (see VoiceSpread)
    edit(notes) {
      const patch   = [['set', ['data', 'notes'], notes]]
      const inverse = [['set', ['data', 'notes'], this.data?.notes ?? null]]

      if (!this.data) {
        patch.unshift(['set', ['data'], {}])
        inverse.push(['del', ['data']])
      }

      this.$root.command('edit',
        {id: this.compID, port: this.port, patch, inverse, desc: 'set notes'})
    },


    onToggle(k) {
      const notes = this.flags.slice()
      notes[k.d]  = !notes[k.d]

      this.$root.command('begin-block', 'set notes')

      // Editing the keys is what makes the set custom: the named scales answer
      // from their own degrees and would go on ignoring these
      if (this.scale != CUSTOM)
        this.$root.command('set-value',
          {id: this.compID, port: 'scale', start: this.scale, end: CUSTOM})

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
    .key(v-for="k in black", :key="k.pc", :style="style(k)", :title="k.name",
      :class="{on: k.on, root: k.isRoot}", @pointerdown.stop,
      @click.stop="onToggle(k)") {{k.name}}

  .key-row.white
    .key(v-for="k in white", :key="k.pc", :style="style(k)", :title="k.name",
      :class="{on: k.on, root: k.isRoot}", @pointerdown.stop,
      @click.stop="onToggle(k)") {{k.name}}
</template>


<style lang="stylus" scoped>
$on   = #4a9eff
$root = #ffd700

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

  .black .key
    background #1a1a1a

    &.on
      background darken($on, 25%)
      color #08182b
</style>
