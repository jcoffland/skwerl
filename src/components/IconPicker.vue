<script>
import {iconNames} from '../icons.js'
import Icon        from '../ui/Icon.vue'


// Which icon a face element wears, picked by looking at them.  A grid of the
// icons themselves rather than a list of their names: what a button says is
// the picture, and `SendToBack` and `BringToFront` are two words apart and
// nothing alike (see ui/Icon.vue, which draws whatever is named here).
//
// A popup rather than a dialog: it is one choice about the element already
// selected, and a modal over the face would hide the thing being decorated.
// Closed by choosing, by Escape, or by pressing anywhere else -- the last on
// the CAPTURE phase, so the press that closes it does not also land on the face
// behind it and change the selection out from under the choice.
export default {
  name:       'IconPicker',
  components: {Icon},
  emits:      ['select'],

  data() {return {open: false, at: {x: 0, y: 0}, search: ''}},


  computed: {
    // Everything the search matches, which is everything when it is empty
    found() {
      const find = this.search.trim().toLowerCase()
      const all  = iconNames()

      return find ? all.filter(n => n.toLowerCase().includes(find)) : all
    },


    // ...and the part of it that is drawn.  There are ~1950 icons and each is a
    // component with an SVG in it; rendering the lot took long enough to hang
    // the popup, so the grid is capped and the search is how the rest is
    // reached.  Every icon is still available -- `found` is the whole set.
    names() {return this.found.slice(0, SHOWN)},
    more()  {return this.found.length - this.names.length},
  },


  beforeUnmount() {this.close()},


  methods: {
    // Opened where it was asked for, and kept on screen: a row near the bottom
    // of the panel would otherwise put the grid off the end of it.
    show(e) {
      const r = e.currentTarget.getBoundingClientRect()

      this.at = {
        x: Math.min(r.left, window.innerWidth  - WIDTH  - 8),
        y: Math.min(r.bottom + 2, window.innerHeight - HEIGHT - 8),
      }

      this.open   = true
      this.search = ''

      document.addEventListener('pointerdown', this.onOutside, true)
      document.addEventListener('keydown', this.onKey, true)
      this.$nextTick(() => this.$refs.find?.focus())
    },


    close() {
      this.open = false
      document.removeEventListener('pointerdown', this.onOutside, true)
      document.removeEventListener('keydown', this.onKey, true)
    },


    onOutside(e) {
      if (!this.$refs.panel?.contains(e.target)) this.close()
    },


    onKey(e) {
      if (e.key != 'Escape') return
      e.stopPropagation()
      this.close()
    },


    pick(name) {
      this.$emit('select', name)
      this.close()
    },
  },
}


// Kept here rather than only in the stylus, since `show` has to place the panel
// before it has been rendered to measure
const WIDTH  = 236
const HEIGHT = 268

// How many are drawn at once (see `names`).  Enough to scroll through and pick
// one by eye, far short of what makes opening the popup a wait.
const SHOWN = 240
</script>


<template lang="pug">
.icon-picker(v-if="open", ref="panel",
  :style="{left: `${at.x}px`, top: `${at.y}px`}")
  input.ip-find(ref="find", v-model="search", placeholder="Find an icon…",
    spellcheck="false")
  .ip-grid
    //- Clearing it is a choice like any other, and the one that is hardest to
    //- reach any other way: an element with an icon shows no caption
    .ip-cell.ip-none(title="No icon", @click="pick(undefined)") ×
    .ip-cell(v-for="n in names", :key="n", :title="n", @click="pick(n)")
      Icon(:ui="{icon: n}")
  .ip-note(v-if="!found.length") Nothing called that
  .ip-note(v-else-if="more") {{more}} more — type to narrow
</template>


<style lang="stylus">
.icon-picker
  position fixed
  z-index 300
  width 236px
  padding 6px
  background #1a1a1a
  border 1px solid #3a3a3a
  border-radius 4px
  box-shadow 0 6px 20px rgba(#000, 0.6)

  .ip-find
    width 100%
    margin-bottom 6px
    padding 3px 5px
    color #ddd
    background #000
    border 1px solid #3a3a3a
    border-radius 3px
    outline none

  .ip-grid
    display grid
    grid-template-columns repeat(7, 1fr)
    gap 2px
    max-height 220px
    overflow-y auto

  .ip-cell
    display flex
    align-items center
    justify-content center
    height 28px
    color #bbb
    border-radius 3px
    cursor pointer

    &:hover
      color #fff
      background #333

    .ui-icon
      width 16px
      height 16px
      font-size 13px

  .ip-none
    color #777
    font-size 12pt
    line-height 1

  .ip-note
    padding 6px 2px 0
    font-size 8.5pt
    color #666
</style>
