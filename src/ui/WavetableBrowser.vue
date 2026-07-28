<script>
import media, {tree} from '../engine/MediaLibrary.js'
import WavetableCard  from './WavetableCard.vue'

// Arrow keys move the selection; up/down are resolved to a row at use
const STEPS = {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -2, ArrowDown: 2}

// A search can match thousands of tables; each card costs a preview fetch
const LIMIT = 400


// Wavetable gallery: folder tree on the left, 3D previews on the right.  The
// media directory holds thousands of tables, so a folder is shown at a time.
// The search box spans the whole library instead, and survives navigating the
// tree -- clearing it drops you in whatever folder you picked meanwhile.
// Emits `pick` with the chosen file.
export default {
  name: 'WavetableBrowser',
  components: {WavetableCard},


  props: {src: {type: String, default: null}},   // currently loaded table
  emits: ['pick', 'audition', 'close'],


  data() {
    return {
      root:    null,
      dir:     null,
      filter:  '',
      sel:     null,
      error:   null,
      loading: true,
    }
  },


  async mounted() {
    // Capture, so Escape can be swallowed before it reaches the app's own
    // handler -- otherwise closing the gallery also leaves the subgraph
    document.addEventListener('keydown', this.onKey, true)

    try {
      const {files} = await media.list('wavetable')
      this.root = tree(files)
      this.dir  = this.startDir()

    } catch (e) {
      this.error = `No media library (${e.message})`
    }

    this.loading = false
  },


  unmounted() {document.removeEventListener('keydown', this.onKey, true)},


  computed: {
    searching() {return !!this.filter.trim()},


    // A search spans the library; otherwise show the open folder
    files() {
      if (!this.root) return []
      if (!this.searching) return this.dir?.files ?? []

      const want = this.filter.trim().toLowerCase()
      const out  = []
      const walk = n => {
        for (const f of n.files)
          if (f.path.toLowerCase().includes(want)) out.push(f)
        n.dirs.forEach(walk)
      }
      walk(this.root)

      return out.slice(0, LIMIT)
    },


    // Say so when there are more matches than the gallery will show
    capped() {return this.files.length == LIMIT},


    crumbs() {
      const out = []
      const walk = (node, trail) => {
        if (node == this.dir) {out.push(...trail, node); return true}
        return node.dirs.some(d => walk(d, [...trail, node]))
      }
      if (this.root && this.dir) walk(this.root, [])
      return out
    },


    // Flattened so the tree renders at any depth without a recursive component
    dirRows() {
      const out  = []
      const walk = (node, depth) => {
        for (const d of node.dirs) {
          out.push({dir: d, depth, key: d.path})
          walk(d, depth + 1)
        }
      }
      if (this.root) walk(this.root, 0)
      return out
    },
  },


  methods: {
    // Open at the folder holding the current table, else the first one with
    // anything in it -- the top of the tree is usually just container folders
    startDir() {
      let best = this.root

      if (this.src) {
        const parts = this.src.split('/')
        parts.pop()
        let node = this.root
        for (const part of parts) {
          const next = node.dirs.find(d => d.name == part)
          if (!next) break
          node = next
        }
        best = node
      }

      const firstWithFiles = node => node.files.length ? node :
        node.dirs.reduce((found, d) => found || firstWithFiles(d), null)

      return firstWithFiles(best) || best
    },


    // The search is library-wide, so it outlives a change of folder
    open(dir) {this.dir = dir},


    // A result's folder, for cards shown outside the folder they live in
    folder(file) {return file.path.slice(0, -(file.name.length + 1))},


    onKey(e) {
      if (e.target.tagName == 'INPUT' && e.key != 'Escape') return

      if (e.key == 'Escape') {
        e.preventDefault()
        e.stopPropagation()          // don't let it exit the subgraph too
        return this.cancel()
      }

      if (e.key == 'Enter' && this.sel) {
        e.preventDefault()
        e.stopPropagation()
        return this.pick(this.sel)
      }

      const step = STEPS[e.key]
      if (!step || !this.files.length) return
      e.preventDefault()
      e.stopPropagation()
      this.move(step)
    },


    // Arrow keys walk the gallery, which auditions as it goes.  Up/down move
    // by a row, so they need the rendered column count.
    move(step) {
      const files = this.files
      const at    = files.findIndex(f => f.path == this.sel?.path)

      if (Math.abs(step) != 1) step = Math.sign(step) * this.columns()
      const next = at < 0 ? (0 < step ? 0 : files.length - 1) : at + step

      this.select(files[Math.max(0, Math.min(files.length - 1, next))])
      this.$nextTick(() => this.$el.querySelector('.wt-card.selected')
        ?.scrollIntoView({block: 'nearest'}))
    },


    columns() {
      const grid = this.$el.querySelector('.wt-grid')
      const card = grid?.querySelector('.wt-card')
      if (!grid || !card) return 1
      return Math.max(1, Math.round(grid.clientWidth / card.offsetWidth))
    },


    // Selecting auditions; only pick commits
    select(file) {
      this.sel = file
      this.$emit('audition', file)
    },


    pick(file) {
      this.sel = file
      this.$emit('pick', file)
    },


    cancel() {
      this.sel = null
      this.$emit('close')
    },
  },
}
</script>


<template lang="pug">
.wt-browser(@pointerdown.stop)
  .wt-head
    span.wt-title Wavetables
    input.wt-filter(v-model="filter", placeholder="search…", spellcheck="false")
    button.wt-close(@click="$emit('close')", title="Close (Esc)") ✕

  .wt-body
    .wt-tree.scrollbar
      .wt-dir(v-for="row in dirRows", :key="row.key",
        :class="{on: dir == row.dir, top: !row.depth}",
        :style="{paddingLeft: (8 + row.depth * 12) + 'px'}",
        @click="open(row.dir)") {{row.dir.name}}

    .wt-main
      .wt-bar
        template(v-if="searching")
          span {{files.length}}{{capped ? '+' : ''}} match{{files.length == 1 ? '' : 'es'}} in the library
        template(v-else)
          span.wt-crumb(v-for="c in crumbs", :key="c.path",
            @click="open(c)") {{c.name || 'library'}}
          span.wt-count ({{files.length}})

      //- The scroller and the grid are separate elements on purpose: a grid
      //- that is also the flex/overflow box ends up sizing its rows to the
      //- space available instead of scrolling
      .wt-scroll.scrollbar
        .wt-grid
          .wt-msg(v-if="loading") Loading…
          .wt-msg(v-else-if="error") {{error}}
          .wt-msg(v-else-if="!files.length") Nothing here
          WavetableCard(v-for="f in files", :key="f.path", :file="f",
            :folder="searching ? folder(f) : ''",
            :selected="sel ? sel.path == f.path : src == f.path",
            @click="select(f)", @dblclick="pick(f)")

      .wt-foot
        span.wt-sel {{sel ? sel.name : 'select a table'}}
        button(@click="cancel") Cancel
        button.primary(:disabled="!sel", @click="pick(sel)") Load
</template>


<style lang="stylus" scoped>
.wt-browser
  position fixed
  left 50%
  top 50%
  transform translate(-50%, -50%)
  width 82vw
  height 76vh
  display flex
  flex-direction column
  background #1e1e1e
  border 1px solid #444
  border-radius 6px
  z-index 1001
  overflow hidden

.wt-head
  display flex
  align-items center
  gap 10px
  padding 6px 10px
  background #262626
  border-bottom 1px solid #333

  .wt-title
    color #ddd
    font-size 13px
    flex 1

  .wt-filter
    background #1a1a1a
    border 1px solid #444
    border-radius 3px
    color #ccc
    font-size 12px
    padding 3px 6px
    width 220px

  .wt-close
    background none
    border none
    color #aaa
    font-size 16px
    cursor pointer

    &:hover
      color #fff

.wt-body
  display flex
  flex 1
  min-height 0

.wt-tree
  width 230px
  overflow-y auto
  border-right 1px solid #333
  padding 4px 0
  flex-shrink 0

  .wt-dir
    color #999
    font-size 12px
    padding 3px 8px
    cursor pointer
    white-space nowrap
    overflow hidden
    text-overflow ellipsis

    &.top
      color #ccc

    &:hover
      background #2a2a2a

    &.on
      background #00ccff33
      color #fff

.wt-main
  display flex
  flex-direction column
  flex 1
  min-width 0
  // Without this the gallery's content sets the height (flex items default to
  // min-height auto) and the grid overflows the dialog instead of scrolling
  min-height 0

.wt-bar
  display flex
  align-items center
  gap 6px
  padding 4px 10px
  color #888
  font-size 11px
  border-bottom 1px solid #2a2a2a

  .wt-crumb
    cursor pointer

    &:hover
      color #ccc

    &:not(:last-of-type)::after
      content ' /'
      color #555

// Scroll container only: no grid, no flex children to negotiate with
.wt-scroll
  flex 1 1 auto
  min-height 0
  overflow-y auto
  overflow-x hidden

.wt-grid
  display grid
  grid-template-columns repeat(auto-fill, minmax(150px, 1fr))
  grid-auto-rows min-content
  gap 6px
  padding 8px

  .wt-msg
    grid-column 1 / -1
    color #777
    font-size 12px
    padding 12px

.wt-foot
  display flex
  align-items center
  gap 8px
  padding 6px 10px
  border-top 1px solid #333
  background #1a1a1a

  .wt-sel
    flex 1
    color #999
    font-size 11px
    white-space nowrap
    overflow hidden
    text-overflow ellipsis

  button
    background #2e2e2e
    color #ccc
    border 1px solid #444
    border-radius 3px
    padding 3px 12px
    font-size 12px
    cursor pointer

    &:hover:not(:disabled)
      background #3a3a3a

    &:disabled
      opacity 0.4
      cursor default

    &.primary
      background #00ccff
      color #000
      border-color #00ccff
</style>
