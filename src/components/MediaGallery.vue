<script>
import MediaPreview from './MediaPreview.vue'
import Dialog       from './Dialog.vue'
import pickList     from './pickList.js'
import registry, {KINDS, parseQuery, parse, joinPath}
  from '../engine/MediaRegistry.js'
import {sources, kindRows, matches} from '../engine/mediaTree.js'
import {startMediaDrag} from './mediaDrag.js'
import {DROPPABLE}      from '../engine/mediaDrop.js'
import {exportMedia}    from '../engine/mediaSave.js'
import {importFiles, ACCEPT} from '../engine/mediaImport.js'


// The media tree as a gallery: the same rows the left panel builds, drawn as a
// folder list beside a grid of previews.  A `kind` filter is what makes this
// the wavetable browser, the sample browser and so on -- there is one dialog.
//
// Selecting auditions; only picking commits.  Emits `audition` and `close` with
// the item the selection is on, and `pick` with every selected item -- what a
// holder of a list does with more than one is its own (see ui/mediaHolder.js).
//
// `folders` makes it a folder picker instead: the user's own library only, the
// grid showing what is already in the folder under the cursor, and `folder`
// emitted with the one chosen.  It is how an item is moved (see LibraryTree).

// Arrow keys move the selection; up/down are resolved to a row at use
const STEPS = {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -2, ArrowDown: 2}

// A folder or a search can hold thousands of items; each tile costs a decode
const LIMIT = 400


export default {
  name:       'MediaGallery',
  components: {MediaPreview, Dialog},
  mixins:     [pickList],


  props: {
    kind:    {type: String,  default: null},  // restrict to one kind
    src:     {type: String,  default: null},  // uri already loaded, to open at
    title:   {type: String,  default: null},
    folders: {type: Boolean, default: false}, // pick a folder, not an item
  },

  emits: ['pick', 'folder', 'audition', 'close'],


  data() {
    return {
      items:   [],
      node:    null,      // what the grid shows: a kind or a folder
      nodeKey: null,      // ...and the tree row it came from
      open:    {},
      filter:  '',
      error:   null,
      loading: true,
      busy:    false,     // a dialog of our own is up over this one
    }
  },


  async mounted() {
    // Capture, so Escape can be swallowed before it reaches the app's own
    // handler -- otherwise closing the gallery also leaves the subgraph
    document.addEventListener('keydown', this.onKey, true)

    // Shown for as long as the caller keeps it mounted; dismissing it through
    // the frame (its close button, or Escape) has to say so.  NOT the
    // backdrop: nothing in the app closes on one, deliberately (Joseph,
    // 2026-09-02) -- a stray click must not throw away what is being chosen.
    this.$refs.dialog.open().then(() => this.$emit('close'))

    try {
      await this.fetch()
    } catch (e) {
      this.error = `No media library (${e.message})`
    }

    this.loading = false
    this.start()
  },


  unmounted() {document.removeEventListener('keydown', this.onKey, true)},


  computed: {
    heading() {
      return this.title ?? (this.kind ? KINDS[this.kind].label : 'Library')
    },


    searching() {return !!this.filter.trim()},


    query() {return parseQuery(this.filter)},


    // The library without the folder markers, which exist to be turned back
    // into folders (see MediaRegistry.tree) and are not items
    shown() {return this.items.filter(i => !i.dir)},


    // Tree rows.  With a kind filter the kind level stays: it is what shows
    // that the same table exists built-in and in the user's own library.
    // Picking a folder is picking one to write into, so only Local is offered.
    rows() {
      const q   = {...this.query, kind: this.kind ?? this.query.kind}
      const out = []

      for (const {source, label} of sources()) {
        if (this.folders && source != 'user') continue

        const kids = kindRows(this.items, source,
          {filter: q, isOpen: this.isOpen, dirsOnly: true})
        if (!kids.length) continue

        out.push({key: source, depth: 0, type: 'source', label, source})
        out.push(...kids)
      }

      return out
    },


    // A search spans the library; otherwise show what the tree has selected
    files() {
      if (this.searching)
        return this.shown.filter(i => matches(i, this.query.text) &&
          (!this.query.kind || i.kind == this.query.kind)).slice(0, LIMIT)

      return (this.node?.files ?? []).slice(0, LIMIT)
    },


    // Say so when there is more here than the gallery will show
    capped() {
      const all = this.searching ? this.shown.length : this.node?.files.length
      return all > LIMIT ? all : 0
    },


    // The grid is what a click selects over (see pickList); `sel` is the tile
    // the selection is on, which is what auditions and what the footer names
    pickable() {return this.files},
    sel()      {return this.focused},


    picked() {
      const n = this.picks.length
      return n < 2 ? this.sel?.name ?? 'select an item' : `${n} selected`
    },


    // What the footer names: where a move would land, or what is selected
    footing() {
      if (!this.folders) return this.picked
      return this.canWrite() ? this.crumbs.join(' / ') : 'pick a folder'
    },


    crumbs() {
      if (!this.node?.kind) return []

      const parts = [KINDS[this.node.kind].label]
      if (this.node.path) parts.push(...this.node.path.split('/'))

      return parts
    },
  },


  methods: {
    isOpen(key)   {return this.searching || !!this.open[key]},
    pickKey(file) {return file.uri},


    // Everything under a node, so picking a kind shows its whole library
    // rather than the handful of files that happen to sit at its root
    under(row) {
      const {kind, source} = row

      if (row.type == 'kind') return {kind, source, path: '', files: row.files}

      const files = []
      const walk  = node => {
        files.push(...node.files)
        node.dirs.forEach(walk)
      }
      walk(row.dir)

      return {kind, source, path: row.dir.path, files}
    },


    // Open where the current item lives, else at the first source and kind
    // that has anything in it.  Picking a folder, an empty one is as good a
    // place to land as any -- it may be the very one just made.
    start(src = this.src) {
      const at = src && parse(src)

      for (const row of this.rows) {
        if (row.type != 'kind' && row.type != 'dir') continue
        const node = this.under(row)
        if (!node.files.length && !this.folders) continue

        if (!at) return this.select(node, row.key)
        if (node.kind == at.kind && node.source == at.source) {
          this.select(node, row.key)
          this.openTo(at)
          return
        }
      }
    },


    // Expand down to a folder and show it; '' is the kind's own root
    showDir(source, kind, path) {
      let key = `${source}/${kind}`

      for (const part of path ? path.split('/') : []) {
        this.open[key] = true
        key = `${key}/${part}`
      }

      const row = this.rows.find(r => r.key == key)
      if (row) this.select(this.under(row), row.key)
    },


    // Open where `at` lives, and select it
    openTo(at) {
      const parts = at.path.split('/')
      parts.pop()
      this.showDir(at.source, at.kind, parts.join('/'))

      const file = this.items.find(i => i.uri == this.src)
      if (file) this.pickOnly(file)
    },


    // Only a container navigates.  The tree holds nothing else, but a guard
    // here is cheaper than trusting that to stay true.
    onRow(row) {
      if (row.type != 'kind' && row.type != 'dir') return
      this.open[row.key] = !this.open[row.key]
      this.select(this.under(row), row.key)
    },


    select(node, key) {
      this.node    = node
      this.nodeKey = key
    },


    // A result's folder, for tiles shown outside the folder they live in
    folder(file) {
      const at = file.path.lastIndexOf('/')
      return at < 0 ? '' : file.path.slice(0, at)
    },


    onKey(e) {
      if (this.busy) return    // a prompt of ours is up: the keys are its own
      if (e.target.tagName == 'INPUT' && e.key != 'Escape') return

      if (e.key == 'Escape') {
        e.preventDefault()
        e.stopPropagation()          // don't let it exit the subgraph too
        return this.cancel()
      }

      if (e.key == 'Enter' && (this.folders || this.sel)) {
        e.preventDefault()
        e.stopPropagation()
        return this.folders ? this.moveHere() : this.load()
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
      const at    = files.findIndex(f => f.uri == this.sel?.uri)

      if (Math.abs(step) != 1) step = Math.sign(step) * this.columns()
      const next = at < 0 ? (0 < step ? 0 : files.length - 1) : at + step

      this.choose(files[Math.max(0, Math.min(files.length - 1, next))])
      this.$nextTick(() => this.$el.querySelector('.mg-card.selected')
        ?.scrollIntoView({block: 'nearest'}))
    },


    columns() {
      const grid = this.$el.querySelector('.mg-grid')
      const card = grid?.querySelector('.mg-card')
      if (!grid || !card) return 1
      return Math.max(1, Math.round(grid.clientWidth / card.offsetWidth))
    },


    // Nothing leaves a folder picker: the grid is there to show what is
    // already in the folder under the cursor
    canDrag(file) {return !this.folders && DROPPABLE.has(file.kind)},


    // A drag off a tile outside the selection replaces it; off one inside it
    // takes the whole selection along
    onDrag(e, file) {
      if (!this.isPicked(file)) this.choose(file)

      const items = this.picks.filter(f => this.canDrag(f))
      startMediaDrag(e, items.length ? items : [file])
    },


    // Selecting auditions; only loading commits.  Ctrl and Shift build the
    // selection up (see pickList); what auditions is the tile just clicked.
    choose(file, e) {
      this.pick(file, e)
      this.$emit('audition', file)
    },


    load() {
      if (this.picks.length) this.$emit('pick', this.picks)
    },


    // A double click commits WHAT IS SELECTED, not just the tile it landed on
    // (Joseph, 2026-09-02).  It used to replace the selection with that one
    // file first, so eight items picked and then double-clicked to confirm
    // loaded one, with nothing to say the other seven had been dropped.
    //
    // The first click of the pair has already selected it, so a double-click
    // on an unpicked tile still loads exactly that tile.
    loadOne(file) {
      if (this.folders) return
      if (!this.isPicked(file)) this.pickOnly(file)
      this.load()
    },


    // --- Folders -------------------------------------------------------------
    // What a folder can be made in, and moved into: the user's own library,
    // where a kind's root is a folder like any other.  Built-in is what
    // shipped.
    canWrite() {return this.node?.source == 'user'},


    moveHere() {
      if (this.canWrite())
        this.$emit('folder', {kind: this.node.kind, path: this.node.path})
    },


    // Made under whatever is selected, and shown once it is there -- an empty
    // folder you cannot see is one you cannot move anything into
    async newFolder() {
      if (!this.canWrite()) return
      const {source, kind, path} = this.node

      this.busy  = true
      const name = await this.$root.prompt(
        {title: 'New Folder', label: 'Folder'})
      this.busy  = false
      if (!name) return

      const dir = joinPath(path, name.replace(/\//g, '-'))

      try {
        await registry.mkdir(kind, dir)
        await this.fetch()
      } catch (e) {return this.error = `Could not create: ${e.message}`}

      this.error = null
      this.showDir(source, kind, dir)
    },


    cancel() {
      this.pickOnly(null)
      this.$emit('close')
    },


    // --- Disk ---------------------------------------------------------------
    // Bring files in from the desktop.  They are imported into the user's
    // library rather than read straight into the component: a project stores
    // only the uri, so a file that never landed here could not be found again
    // on the next load.
    onImport() {
      const inp    = document.createElement('input')
      inp.type     = 'file'
      inp.multiple = true
      inp.accept   = this.kind ? KINDS[this.kind].exts.join(',') : ACCEPT

      inp.onchange = async () => {
        const {added, errors} = await importFiles([...inp.files], this.kind)

        this.error = errors.length ? errors.join('; ') : null
        await this.reload(added[0])
      }

      inp.click()
    },


    async onExport() {
      for (const file of this.picks)
        try {await exportMedia(file.uri)}
        catch (e) {return this.error = `Could not export: ${e.message}`}
    },


    // Folder markers included: they are what the tree makes an empty folder
    // out of, and it is the tree that sorts them back out (MediaRegistry.tree)
    async fetch() {
      this.items = await registry.list(
        {...(this.kind ? {kind: this.kind} : {}), dirs: true})
    },


    // Re-read the library and open where `at` lives, so something just imported
    // is what the selection lands on
    async reload(at = null) {
      this.node = null
      await this.fetch()
      this.start(at ?? this.src)
    },
  },
}
</script>


<template lang="pug">
Dialog.media-gallery(ref="dialog")
  template(#header)
    h2
      .fa.fa-folder-open
      span {{heading}}
    input.mg-filter(v-model="filter", placeholder="search…", spellcheck="false")

  .mg-body
    .mg-tree
      .mg-row(v-for="row in rows", :key="row.key",
        :class="[row.type, {on: nodeKey == row.key}]",
        :style="{paddingLeft: `${8 + row.depth * 12}px`}", @click="onRow(row)")
        span.mg-arrow(v-if="row.type != 'source'")
          | {{row.type == 'dir' && !row.hasDirs ? '' : isOpen(row.key) ? '▾' : '▸'}}
        .fa.mg-icon(v-if="row.icon", :class="row.icon")
        span.mg-label {{row.label}}
        span.mg-count(v-if="row.count != null") {{row.count}}

    .mg-main
      .mg-bar
        template(v-if="searching")
          span {{files.length}} of {{shown.length}} in the library
        template(v-else)
          span.mg-crumb(v-for="(c, i) in crumbs", :key="i") {{c}}
          span.mg-num ({{node ? node.files.length : 0}})
        span.mg-capped(v-if="capped") showing the first {{files.length}}

      //- The scroller and the grid are separate elements on purpose: a grid
      //- that is also the flex/overflow box ends up sizing its rows to the
      //- space available instead of scrolling
      .mg-scroll.scroller
        .mg-grid
          .mg-msg(v-if="loading") Loading…
          .mg-msg(v-else-if="error") {{error}}
          .mg-msg(v-else-if="!files.length") Nothing here
          .mg-card(v-for="f in files", :key="f.uri", :draggable="canDrag(f)",
            :class="{selected: isPicked(f)}",
            @click="choose(f, $event)", @dblclick="loadOne(f)",
            @dragstart="onDrag($event, f)")
            MediaPreview(:item="f", lazy,
              :folder="searching ? folder(f) : ''")

  template(#footer)
    span.mg-sel {{footing}}
    button.cancel-button(:inert="!canWrite()", @click="newFolder",
      title="Make a folder under the one selected") New Folder…
    template(v-if="!folders")
      button.cancel-button(@click="onImport",
        title="Import a file from disk into the library") Import…
      button.cancel-button(:inert="!picks.length", @click="onExport",
        title="Write the selected items out to disk") Export
    button.cancel-button(@click="cancel") Cancel
    button.accept-button(v-if="folders", :inert="!canWrite()",
      @click="moveHere") Move Here
    button.accept-button(v-else, :inert="!picks.length", @click="load") Load
</template>


<style lang="stylus" scoped>
// The shared frame (see Dialog.vue), sized for a gallery.  Its own elements are
// slot content and so carry this scope; the frame's do not, hence :deep.
.media-gallery
  width 82vw
  max-width none
  height 76vh
  max-height none

  :deep(.dialog-content)
    display flex
    padding 0
    overflow hidden

  :deep(.dialog-header) h2
    flex 1

.mg-filter
  background #1a1a1a
  border 1px solid #444
  border-radius 3px
  color #ccc
  font-size 12px
  padding 3px 6px
  width 220px
  margin-right 16px

.mg-body
  display flex
  flex 1
  min-width 0
  min-height 0
  background #111

.mg-tree
  width 250px
  overflow-y auto
  border-right 1px solid #333
  padding 4px 0
  flex-shrink 0

  .mg-row
    display flex
    align-items center
    gap 4px
    color #999
    font-size 12px
    padding 3px 8px
    cursor pointer
    white-space nowrap

    &:hover
      background #2a2a2a

    .mg-arrow
      width 10px
      flex-shrink 0
      color #666

    .mg-icon
      flex-shrink 0
      font-size 10px
      opacity 0.7

    .mg-label
      overflow hidden
      text-overflow ellipsis

    .mg-count
      margin-left auto
      padding-left 6px
      font-size 10px
      color #555

  .mg-row.source
    color #ddd
    text-transform uppercase
    font-size 10px
    letter-spacing 0.5px

  .mg-row.kind
    color #5ccacb

  .mg-row.on
    background #00ccff33
    color #fff

.mg-main
  display flex
  flex-direction column
  flex 1
  min-width 0
  // Without this the gallery's content sets the height (flex items default to
  // min-height auto) and the grid overflows the dialog instead of scrolling
  min-height 0

.mg-bar
  display flex
  align-items center
  gap 6px
  padding 4px 10px
  color #888
  font-size 11px
  border-bottom 1px solid #2a2a2a

  .mg-crumb:not(:last-of-type)::after
    content ' /'
    color #555

  .mg-capped
    margin-left auto
    color #a80

// Scroll container only: no grid, no flex children to negotiate with
.mg-scroll
  flex 1 1 auto
  min-height 0
  overflow-y auto
  overflow-x hidden

.mg-grid
  display grid
  grid-template-columns repeat(auto-fill, minmax(150px, 1fr))
  grid-auto-rows 132px
  gap 6px
  padding 8px
  user-select none     // else a Shift-click drags a text selection with it

  .mg-msg
    grid-column 1 / -1
    color #777
    font-size 12px
    padding 12px

  .mg-card
    display flex
    background #0a0a0a
    border 1px solid #333
    border-radius 3px
    cursor pointer
    overflow hidden

    &:hover
      border-color #555

    &.selected
      border-color #00ccff

    // A tile is too narrow for name, facts and size on one line
    :deep(.mp-foot)
      flex-wrap wrap

      .mp-name
        flex 1 0 100%

// Sits in the shared footer, which pushes the buttons right on its own
.mg-sel
  flex 1
  color #999
  font-size 11px
  white-space nowrap
  overflow hidden
  text-overflow ellipsis

    &.primary
      background #00ccff
      color #000
      border-color #00ccff
</style>
