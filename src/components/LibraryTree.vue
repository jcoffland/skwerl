<script>
import MediaPreview  from './MediaPreview.vue'
import GridComponent from './GridComponent.vue'
import GridPortMap   from './GridPortMap.js'
import PopupMenu     from './PopupMenu.vue'
import pickList      from './pickList.js'
import libraries     from '../engine/Libraries.js'
import {GRID_SIZE}   from '../engine/Compound.js'
import registry, {KINDS, parseQuery} from '../engine/MediaRegistry.js'
import {sources, kindRows}           from '../engine/mediaTree.js'
import {hideDragImage}  from './dragImage.js'
import {startMediaDrag} from './mediaDrag.js'
import {DROPPABLE}      from '../engine/mediaDrop.js'
import {ACCEPT, importFiles} from '../engine/mediaImport.js'
import {exportMedia}         from '../engine/mediaSave.js'


// Browse everything Skwerl holds: source over kind over folders over items,
// with a preview of the selection below.  Component libraries are the one kind
// shown by what is loaded rather than by its files -- a library is a container
// the tree opens, and only a loaded one has contents to show.  Dropping a
// library component on the grid inserts a reference to it, not a copy.
//
// Folders start closed: the media tree runs to thousands of files and only what
// is open is rendered.  A search opens everything, but filters first.
const OPEN_KEY = 'libOpen'

// Media folders start closed -- the tree runs to thousands of files -- but the
// component libraries are what this panel was for, so they start open.
const OPEN_DEFAULT =
  {disk: 1, user: 1, 'disk/library': 1, 'user/library': 1}


export default {
  name:       'LibraryTree',
  components: {MediaPreview, GridComponent, PopupMenu},
  mixins:     [pickList],

  // The inert GridComponent in the preview injects a portMap, so give it one
  provide() {return {portMap: new GridPortMap}},


  data() {
    return {
      items:   [],            // every media item, from every source
      query:   '',
      open:    JSON.parse(localStorage.getItem(OPEN_KEY) ||
        JSON.stringify(OPEN_DEFAULT)),
      height:  +localStorage.getItem('libPreviewHeight') || 180,
      target:  null,          // context menu subject
      error:   null,
      overKey: null,          // branch a file drop would land in
      kindOnly: null,         // kind picked from the icon strip
    }
  },


  mounted() {
    this.reload()
    this.off = registry.onChange(() => this.reload())
  },


  unmounted() {this.off?.()},


  computed: {
    searching() {return !!this.query.trim()},


    sources() {return sources()},


    kinds() {
      return Object.entries(KINDS)
        .map(([kind, spec]) => ({kind, label: spec.label, icon: spec.icon}))
    },


    // The icon strip and the `kind:` word in the search box mean the same
    // thing; the strip wins, since it is the one you can see
    filter() {
      const q = parseQuery(this.query)
      return this.kindOnly ? {...q, kind: this.kindOnly} : q
    },


    // The whole tree, flattened: rendering it recursively would need a
    // component per level for what is really one scrolling list.
    rows() {
      const q   = this.filter
      const out = []

      for (const {source, label} of this.sources) {
        const kids = this.sourceRows(source, q)
        if (!kids.length) continue

        // Everything under the source, not just what happens to be expanded
        out.push({key: source, depth: 0, type: 'source', label,
          count: kids.reduce((n, r) =>
            n + (r.depth == 1 ? r.count ?? 0 : 0), 0)})
        if (this.isOpen(source)) out.push(...kids)
      }

      return out
    },


    // Only a leaf is picked; a branch row is something to open (see pickList)
    pickable() {
      return this.rows.filter(r => r.type == 'item' || r.type == 'comp')
    },


    // What the preview shows, one or the other: the last row clicked
    sel()     {return this.focused?.type == 'item' ? this.focused.item : null},
    selComp() {return this.focused?.type == 'comp' ? this.focused.comp : null},


    selected() {
      const ref = this.selComp?.ref
      return ref && this.$root.libComps.find(c =>
        c.ref.lib == ref.lib && c.ref.name == ref.name)
    },


    // What the menu acts on: the whole selection, since the clicked row is
    // made part of it first (see openMenu)
    pickedItems() {return this.picks.filter(p => p.type == 'item')},
    pickedComps() {return this.picks.filter(p => p.type == 'comp')},


    menu() {
      const t = this.target
      if (!t) return []

      // A shipped entry is read-only: editing one could not be saved (see
      // Libraries.store), so it is not offered.  Drop it in a project and Save
      // to Library to make a copy of your own.
      if (t.type == 'comp') {
        const n = this.pickedComps.length
        if (t.builtin) return []
        const items = n < 2 ? [{name: 'edit', label: 'Edit'}] : []
        items.push({name: 'delete', label: this.verb('Delete', n)})
        return items
      }

      if (t.type == 'lib') {
        const items = [{name: 'save-lib', label: 'Save Library…'}]
        if (!t.lib.builtin) items.push({name: 'remove-lib', label: 'Remove Library'})
        return items
      }

      // Built-in media is read-only, so what Delete offers is only the user's
      // own -- and it says how many that is (see delItems)
      if (t.type == 'item') {
        const n   = this.pickedItems.length
        const del = this.pickedItems.filter(p => p.item.source == 'user').length
        const items = [{name: 'export', label: `${this.verb('Save', n)}…`}]
        if (del) items.push({name: 'del-item', label: this.verb('Delete', del)})
        return items
      }

      return []
    },


    menuLabel() {
      const t = this.target
      if (!t) return null

      const n = t.type == 'comp' ? this.pickedComps.length :
        t.type == 'item' ? this.pickedItems.length : 1

      if (1 < n) return `${n} selected`

      return t.type == 'comp' ? t.comp.ref.name : t.label
    },
  },


  methods: {
    message(msg) {this.$root.message(msg)},
    refresh()    {this.$root.refreshLibs()},


    async reload() {
      try {
        this.items = await registry.list({})
        this.error = null

      } catch (e) {
        this.error = e.message
      }
    },


    // --- Rows ----------------------------------------------------------------
    // Searching opens everything, having filtered it first.  Picking a kind
    // opens that kind's own rows, so the strip shows something at one click,
    // but not its folders -- one of them holds fifteen hundred tables.
    isOpen(key) {
      return this.searching || !!this.open[key] ||
        (!!this.kindOnly && key.endsWith(`/${this.kindOnly}`) &&
          key.split('/').length == 2)
    },


    toggleKind(kind) {
      this.kindOnly = this.kindOnly == kind ? null : kind
    },


    toggle(key) {
      this.open[key] = !this.open[key]
      localStorage.setItem(OPEN_KEY, JSON.stringify(this.open))
    },


    sourceRows(source, q) {
      return [
        ...kindRows(this.items, source, {filter: q, isOpen: this.isOpen}),
        ...this.libRows(source, q),
      ]
    },


    // Component libraries sit where a kind does, but hold loaded libraries
    // rather than files: library over category over component, as the palette
    // groups them.
    libRows(source, q) {
      if (q.kind && q.kind != 'library') return []

      const key  = `${source}/library`
      const libs = []
      let total  = 0

      for (const lib of this.$root.libList) {
        if (!!lib.builtin != (source == 'disk')) continue

        const comps = this.$root.libComps.filter(c => c.ref.lib == lib.name &&
          (!q.text || `library ${lib.name} ${c.ref.name}`
            .toLowerCase().includes(q.text)))
        if (this.searching && !comps.length) continue

        total += comps.length
        libs.push({lib, comps})
      }

      if (!libs.length && q.kind != 'library') return []

      const out = [{key, depth: 1, type: 'kind', kind: 'library', source,
        label: KINDS.library.label, icon: KINDS.library.icon, count: total}]
      if (!this.isOpen(key)) return out

      for (const {lib, comps} of libs) {
        const libKey = `${key}/${lib.name}`
        out.push({key: libKey, depth: 2, type: 'lib', label: lib.name, lib,
          count: comps.length})
        if (!this.isOpen(libKey)) continue

        const cats = {}
        for (const comp of comps) (cats[comp.cat ?? 'other'] ??= []).push(comp)

        for (const cat of Object.keys(cats).sort()) {
          const catKey = `${libKey}/${cat}`
          out.push({key: catKey, depth: 3, type: 'cat', label: cat,
            count: cats[cat].length})
          if (!this.isOpen(catKey)) continue

          for (const comp of cats[cat].sort((a, b) =>
            a.ref.name.localeCompare(b.ref.name)))
            out.push({key: `${catKey}/${comp.ref.name}`, depth: 4,
              type: 'comp', label: comp.ref.name, comp,
              builtin: !!lib.builtin})
        }
      }

      return out
    },


    // --- Selection -----------------------------------------------------------
    // Ctrl-click adds one, Shift-click a run; see pickList.  A row is held by
    // its key, so what is picked survives a folder closing under it.
    pickKey(row) {return row.key},


    verb(word, n) {return n < 2 ? word : `${word} ${n}`},


    rowClass(row) {
      return [row.type, {selected: this.isPicked(row),
        'drop-into': this.overKey == row.key && !!this.dropTarget(row.key).kind}]
    },


    canPick(row) {return row.type == 'item' || row.type == 'comp'},


    onRow(row, e) {
      if (this.canPick(row)) this.pick(row, e)
      else this.toggle(row.key)
    },


    // A component opens for editing, a project opens as the project; anything
    // that plays, plays.  The preview decides what qualifies -- but the click
    // that selected this row is still only in the model, so let it reach the
    // preview before asking.
    async onDblClick(row) {
      if (row.type == 'comp') return this.$root.editLibComponent(row.comp)
      if (row.type != 'item') return
      if (row.item.kind == 'project')
        return this.$root.openProjectMedia(row.item.uri)

      await this.$nextTick()
      this.$refs.preview?.togglePlay()
    },


    // --- Drag ----------------------------------------------------------------
    canDrag(row) {
      return row.type == 'comp' ||
        (row.type == 'item' && DROPPABLE.has(row.item.kind))
    },


    // A drag off a row that is already picked takes the whole selection with
    // it; off one that is not, that row becomes the selection.  Components go
    // one at a time: the grid previews a single pending component under the
    // cursor (see onDragStart), where a media item has nothing to preview.
    onRowDrag(e, row) {
      if (!this.isPicked(row)) this.pickOnly(row)
      if (row.type == 'comp') return this.onDragStart(e, row.comp)

      const items = this.pickedItems
        .map(p => p.item).filter(i => DROPPABLE.has(i.kind))

      startMediaDrag(e, items.length ? items : [row.item])
    },


    onDragStart(e, comp) {
      this.$root.onPaletteStart(comp)
      hideDragImage(e)                  // the grid previews the drop itself
      e.dataTransfer.setData('comp', comp.type)
      e.dataTransfer.effectAllowed = 'move'
    },


    onDragEnd(e) {this.$root.onPaletteEnd(e)},


    // --- Importing files -----------------------------------------------------
    // Dropping onto a branch of Mine says which kind you meant; anywhere else
    // the file decides for itself.  Built-in is read-only, so a drop there is
    // treated as a drop on nothing.
    dropTarget(key) {
      const row = key && this.rows.find(r => r.key == key)
      if (!row || row.source != 'user') return {}

      if (row.type == 'kind') return {kind: row.kind, dir: ''}
      if (row.type == 'dir')  return {kind: row.kind, dir: row.dir.path}
      if (row.type == 'item')
        return {kind: row.kind, dir: row.item.path.split('/').slice(0, -1).join('/')}

      return {}
    },


    hasFiles(e) {return [...(e.dataTransfer?.types ?? [])].includes('Files')},


    onFilesOver(e) {
      if (!this.hasFiles(e)) return

      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
      this.overKey = e.target.closest('.lt-row')?.dataset.key ?? ''
    },


    onFilesLeave(e) {
      if (!this.$el.contains(e.relatedTarget)) this.overKey = null
    },


    async onFilesDrop(e) {
      if (!this.hasFiles(e)) return
      e.preventDefault()

      const {kind, dir} = this.dropTarget(this.overKey)
      this.overKey = null
      await this.importInto([...e.dataTransfer.files], kind, dir)
    },


    pickFiles() {
      const input  = document.createElement('input')
      input.type   = 'file'
      input.accept = ACCEPT
      input.multiple = true
      input.onchange = () => this.importInto([...input.files])
      input.click()
    },


    async importInto(files, kind = null, dir = '') {
      if (!files.length) return

      const {added, errors} = await importFiles(files, kind, dir)

      if (errors.length) this.message(errors[0])
      else if (added.length) {
        this.message(`Imported ${added.length} file` +
          (added.length == 1 ? '' : 's'))
        await this.reload()

        // The row key of a media item is its uri (see mediaTree.fileRows), so
        // one just imported can be picked before its folder has been opened
        const item = this.items.find(i => i.uri == added[0])
        if (item) this.pickOnly({key: item.uri, type: 'item', item})
      }
    },


    // --- Menu ----------------------------------------------------------------
    // Right-clicking outside the selection replaces it, so what the menu offers
    // is always what is highlighted
    openMenu(e, row) {
      this.target = row
      if (this.canPick(row) && !this.isPicked(row)) this.pickOnly(row)
      if (this.menu.length) this.$refs.menu.open(e)
    },


    onMenu(item) {
      const t = this.target
      if (!t) return

      switch (item.name) {
      case 'edit':       this.$root.editLibComponent(t.comp); break
      case 'delete':     this.delComponents(this.pickedComps); break
      case 'save-lib':   this.saveLib(t.lib.name);            break
      case 'remove-lib': this.removeLib(t.lib.name);          break
      case 'export':     this.exportItems(this.pickedItems);  break
      case 'del-item':   this.delItems(this.pickedItems);     break
      }
    },


    // One question for the whole selection: named where it is one thing, and
    // counted where it is not
    ask(rows, what, title) {
      const message = rows.length == 1 ? `Delete ${what}?` :
        `Delete ${rows.length} ${title.toLowerCase()}s?`

      return this.$root.confirm({title, label: 'Delete', message})
    },


    async delComponents(rows) {
      const one = rows[0]?.comp.ref
      if (!rows.length || !await this.ask(rows,
        `“${one.name}” from ${one.lib}`, 'Component')) return

      for (const {comp} of rows)
        libraries.delComponent(comp.ref.lib, comp.ref.name)

      this.dropPicks(rows)
      this.refresh()
      this.message(`Deleted ${rows.length == 1 ? one.name :
        `${rows.length} components`}`)
    },


    // Out of the library and onto the desktop, verbatim
    async exportItems(rows) {
      for (const {item} of rows)
        try {await exportMedia(item.uri)}
        catch (e) {return this.message(`Could not save: ${e.message}`)}
    },


    async delItems(rows) {
      // Built-in media is read-only, so a mixed selection deletes what it can
      const del = rows.filter(r => r.item.source == 'user')
      if (!del.length || !await this.ask(del, `“${del[0].item.name}”`, 'Item'))
        return

      for (const {item} of del)
        try {
          await registry.remove(item.uri)
        } catch (e) {return this.message(`Could not delete: ${e.message}`)}

      this.dropPicks(del)
      await this.reload()
      this.message(`Deleted ${del.length == 1 ? del[0].item.name :
        `${del.length} items`}`)
    },


    // --- Library files -------------------------------------------------------
    async newLib() {
      const name = await this.$root.prompt(
        {title: 'New Library', label: 'Library'})
      if (!name) return

      try {
        libraries.create(name)
      } catch (e) {return this.message(e.message)}

      this.refresh()
      this.message(`Created library ${name}`)
    },


    openLib() {
      const input  = document.createElement('input')
      input.type   = 'file'
      input.accept = '.skwerl-lib'

      input.onchange = e => {
        const file = e.target.files[0]
        if (!file) return

        const reader = new FileReader
        reader.onload = async ev => {
          try {
            const lib = JSON.parse(ev.target.result)
            if (libraries.has(lib?.library) &&
              !await this.$root.confirm({title: 'Replace?', label: 'Replace',
                message: `Replace the loaded “${lib.library}” library?`})) return

            const name = libraries.open(lib)
            const n    = this.$root.relinkLibrary(name)
            this.message(`Opened library ${name}` +
              (n ? ` — updated ${n} instance${n == 1 ? '' : 's'}` : ''))
            this.refresh()

          } catch (err) {this.message(`Error loading library: ${err.message}`)}
        }
        reader.readAsText(file)
      }

      input.click()
    },


    saveLib(name) {
      this.$root.downloadFile(`${name}.skwerl-lib`,
        JSON.stringify(libraries.toJSON(name), null, 2) + '\n')
      this.message(`Saved ${name}.skwerl-lib`)
    },


    async removeLib(name) {
      if (!await this.$root.confirm({title: 'Remove Library', label: 'Remove',
        message: `Remove the “${name}” library?`})) return

      libraries.remove(name)
      this.dropPicks(this.pickedComps.filter(p => p.comp.ref.lib == name))
      this.refresh()
      this.message(`Removed library ${name}`)
    },


    // --- Preview -------------------------------------------------------------
    gridSize() {return GRID_SIZE},


    // Rendered at GRID_SIZE and scaled: px-positioned face elements don't
    // follow the grid size, so any other size splits the face from its body.
    compStyle(comp) {
      const scale = Math.min(1, 110 / (comp.height * GRID_SIZE))
      return {width: `${comp.width * GRID_SIZE * scale}px`,
        height: `${comp.height * GRID_SIZE * scale}px`, '--scale': scale}
    },


    startResize(e) {
      this._startY = e.clientY
      this._startH = this.height
      document.addEventListener('pointermove', this.onResize)
      document.addEventListener('pointerup',   this.endResize)
    },


    onResize(e) {
      const dy = this._startY - e.clientY
      this.height = Math.max(60, Math.min(500, this._startH + dy))
    },


    endResize() {
      document.removeEventListener('pointermove', this.onResize)
      document.removeEventListener('pointerup',   this.endResize)
      localStorage.setItem('libPreviewHeight', this.height)
    },
  },
}
</script>


<template lang="pug">
.library-tree
  .lt-header
    span.lt-title Library
    .lt-actions
      .fa.fa-upload(title="Import files…", @click="pickFiles")
      .fa.fa-plus(title="New library", @click="newLib")
      .fa.fa-folder-open(title="Open library", @click="openLib")
      .fa.fa-refresh(title="Rescan media", @click="reload")

  input.lt-search(v-model="query", spellcheck="false",
    placeholder="search — name, or kind:curve")

  .lt-kinds
    .lt-kind(v-for="k in kinds", :key="k.kind", :title="k.label",
      :class="{on: kindOnly == k.kind}", @click="toggleKind(k.kind)")
      .fa(:class="k.icon")

  .lt-tree(:class="{files: overKey != null}", @dragenter="onFilesOver",
    @dragover="onFilesOver", @dragleave="onFilesLeave", @drop="onFilesDrop")
    .lt-error(v-if="error") {{error}}
    .lt-empty(v-else-if="!rows.length") Nothing here

    .lt-row(v-for="row in rows", :key="row.key", :data-key="row.key",
      :class="rowClass(row)",
      :style="{paddingLeft: `${6 + row.depth * 12}px`}",
      :draggable="canDrag(row)",
      @click="onRow(row, $event)", @dblclick="onDblClick(row)",
      @contextmenu.prevent.stop="openMenu($event, row)",
      @dragstart="onRowDrag($event, row)", @dragend="onDragEnd")
      span.lt-arrow(v-if="row.type != 'item' && row.type != 'comp'")
        | {{isOpen(row.key) ? '▾' : '▸'}}
      .fa.lt-icon(v-if="row.icon", :class="row.icon")
      span.lt-label {{row.label}}
      span.lt-tag(v-if="row.type == 'lib' && row.lib.builtin") built-in
      span.lt-count(v-if="row.count != null") {{row.count}}

  .lt-divider(@pointerdown="startResize")

  .lt-preview(:style="{height: `${height}px`}")
    .lt-comp(v-if="selected", :style="compStyle(selected)")
      GridComponent(:comp="selected", inert, noMenu, :positioned="false",
        :gridSize="gridSize()")
    MediaPreview(v-else, ref="preview", :item="sel", transport)

  PopupMenu(ref="menu", :label="menuLabel", :menu="menu", @select="onMenu")
</template>


<style lang="stylus">
.library-tree
  flex 1
  display flex
  flex-direction column
  min-height 0

  .lt-header
    display flex
    align-items center
    gap 4px
    padding 4px 6px
    border-bottom 1px solid #2a2a2a

    .lt-title
      flex 1
      font-size 8pt
      color #888
      text-transform uppercase

    .lt-actions
      display flex
      gap 6px
      color #888

      > .fa
        cursor pointer

        &:hover
          color #fff

  .lt-search
    flex-shrink 0
    margin 4px 6px
    padding 2px 5px
    background #000
    border 1px solid #3a3a3a
    border-radius 3px
    color #ccc
    font-size 9pt

    &::placeholder
      color #555

  .lt-kinds
    flex-shrink 0
    display flex
    gap 2px
    padding 2px 6px 4px

    .lt-kind
      flex 1
      display flex
      align-items center
      justify-content center
      padding 3px 0
      border-radius 3px
      color #777
      cursor pointer

      &:hover
        color #ccc
        background #222

      &.on
        color #000
        background #5ccacb

  .lt-tree
    flex 1
    overflow auto
    padding 4px 0
    font-size 9pt
    user-select none     // else a Shift-click drags a text selection with it

    // A file from the desktop is over the tree
    &.files
      outline 1px dashed #4a9eff
      outline-offset -2px

    .lt-row.drop-into
      background #4a9eff44

    .lt-empty, .lt-error
      color #666
      padding 2px 8px

    .lt-error
      color #c66

    .lt-row
      display flex
      align-items center
      gap 4px
      padding 2px 6px
      cursor pointer
      white-space nowrap

      &:hover
        background #222

      &.selected
        background #2b4a6b
        color #fff

      .lt-arrow
        width 10px
        flex-shrink 0
        color #777

      .lt-icon
        flex-shrink 0
        font-size 8pt
        opacity 0.7

      .lt-label
        overflow hidden
        text-overflow ellipsis

      .lt-tag
        font-size 7pt
        color #666

      .lt-count
        margin-left auto
        padding-left 6px
        font-size 7pt
        color #555

    .lt-row.source
      color #ddd
      text-transform uppercase
      font-size 8pt
      letter-spacing 0.5px

    .lt-row.kind, .lt-row.lib
      color #5ccacb

    .lt-row.cat
      color #8ab
      text-transform capitalize

    .lt-row.dir
      color #999

    .lt-row.item
      color #bbb

      &[draggable=true]
        cursor grab

        &:active
          cursor grabbing

    .lt-row.comp
      color #ccc
      cursor grab

      &:active
        cursor grabbing

  .lt-divider
    height 5px
    flex-shrink 0
    cursor ns-resize
    background #2a2a2a

    &:hover
      background #4a9eff

  .lt-preview
    flex-shrink 0
    display flex
    align-items center
    justify-content center
    overflow hidden

    .lt-comp
      cursor grab

      .grid-component
        transform-origin top left
        scale var(--scale)
</style>
