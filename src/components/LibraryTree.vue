<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import PopupMenu     from './PopupMenu.vue'
import MediaGallery  from './MediaGallery.vue'
import MediaKinds    from './MediaKinds.vue'
import MediaPreview  from './MediaPreview.vue'
import CompFace      from './CompFace.vue'
import PanelDivider  from './PanelDivider.vue'
import SearchBox     from './SearchBox.vue'
import pickList      from './pickList.js'
import {typing}      from '../ui/keys.js'
import panel         from './panelState.js'
import libraries     from '../engine/Libraries.js'
import registry, {KINDS, parseQuery, parse, baseName, dirOf, joinPath}
  from '../engine/MediaRegistry.js'
import {sources, kindRows}           from '../engine/mediaTree.js'
import {hideDragImage}  from './dragImage.js'
import {startMediaDrag, dragKinds, mediaURIs} from './mediaDrag.js'
import {DROPPABLE}      from '../engine/mediaDrop.js'
import {importFiles}         from '../engine/mediaImport.js'
import {exportMedia}         from '../engine/mediaSave.js'
import {unpackLibrary}       from '../engine/projectFile.js'
import {installBlobs} from '../engine/mediaCarry.js'
import {canMove, renameMedia} from './mediaRename.js'
import {lengthTitle, hoverLength} from './mediaLength.js'
import {compHelp}            from './uiElement.js'


// Browse everything Skwerl holds: source over kind over folders over items.
// Component libraries are the one kind shown by what is loaded rather than by
// its files -- a library is a container the tree opens, and only a loaded one
// has contents to show.  Dropping a library component on the grid inserts a
// reference to it, not a copy.
//
// What is picked is previewed under the tree.  A double-click opens a sample
// or a wavetable for editing in the bottom panel's media tab, since a column
// this narrow can show a waveform but not an editor for one (see
// MediaPanel.vue).
//
// Folders start closed: the media tree runs to thousands of files and only what
// is open is rendered.  A search opens everything, but filters first.
const OPEN_KEY  = 'libOpen'
const SPLIT_KEY = 'libSplit'    // the tree's share of the column

// Media folders start closed -- the tree runs to thousands of files -- but the
// component libraries are what this panel was for, so they start open.
const OPEN_DEFAULT =
  {disk: 1, user: 1, 'disk/library': 1, 'user/library': 1}

// Same one as the workspace dialog's, spelled the same so both are found at
// once if there is ever a third
const plural = (n, unit) => `${n} ${unit}${n == 1 ? '' : 's'}`


export default {
  name:       'LibraryTree',
  components: {PopupMenu, MediaGallery, MediaKinds, MediaPreview, CompFace,
    PanelDivider, SearchBox},
  mixins:     [pickList],


  data() {
    return {
      items:   [],            // every media item, from every source
      moving:  null,          // rows the folder picker is open for
      query:   '',
      open:    JSON.parse(localStorage.getItem(OPEN_KEY) ||
        JSON.stringify(OPEN_DEFAULT)),
      browsing: null,         // the media browser's mode while it is up
      saving:  null,          // ...and which loaded library it would write
      target:  null,          // context menu subject
      cursorKey: null,        // row the arrow keys are on (see onKey)
      error:   null,
      overKey: null,          // branch a file drop would land in
      kindOnly: null,         // kind picked from the icon strip
      split:   +localStorage.getItem(SPLIT_KEY) || 0.6,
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


    // What the preview shows, one or the other: the last row clicked.  A
    // component entry is resolved against the loaded libraries here, since only
    // the tree knows the row was one.
    sel() {
      const row = this.focused
      if (row?.type == 'item') return {item: row.item}

      const ref = row?.type == 'comp' ? row.comp.ref : null
      const comp = ref && this.$root.libComps.find(c =>
        c.ref.lib == ref.lib && c.ref.name == ref.name)

      return comp ? {comp} : null
    },


    // What the menu acts on: the whole selection, since the clicked row is
    // made part of it first (see openMenu)
    pickedItems() {return this.picks.filter(p => p.type == 'item')},
    pickedComps() {return this.picks.filter(p => p.type == 'comp')},


    // What Move… acts on, and only all of one kind: what is picked is a folder,
    // and a folder belongs to a kind (see canMove)
    movable() {
      const rows = this.pickedItems.filter(p => canMove(p.item))

      return rows.every(r => r.item.kind == rows[0]?.item.kind) ? rows : []
    },


    moveTitle() {
      const n = this.moving?.length ?? 0
      return `Move ${n == 1 ? `“${this.moving[0].item.name}”` : `${n} items`}`
    },


    menu() {
      const t = this.target
      if (!t) return []

      // A shipped entry is read-only: editing one could not be saved (see
      // Libraries.store), so it is not offered.  Drop it in a project and Save
      // to Library to make a copy of your own.
      //
      // Its saved versions wherever it can be written, a shipped one in DEV
      // included (see Libraries.writable)
      if (t.type == 'comp') {
        const n    = this.pickedComps.length
        const hist = n < 2 && libraries.writable(t.comp.ref.lib)
          ? [{name: 'history', label: 'History…'}] : []
        if (t.builtin) return hist

        const items = n < 2 ? [{name: 'edit', label: 'Edit'}, ...hist] : []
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
        const mv  = this.movable.length
        const del = this.pickedItems.filter(p => p.item.source == 'user').length
        const items = [{name: 'export', label: `${this.verb('Export', n)}…`}]
        // One at a time: a rename is a name, and several items cannot share one
        if (n == 1 && canMove(t.item))
          items.push({name: 'rename', label: 'Rename…'},
            {name: 'history', label: 'History…'})
        if (mv)  items.push({name: 'move', label: `${this.verb('Move', mv)}…`})
        if (del) items.push({name: 'del-item', label: this.verb('Delete', del)})
        return items
      }

      // A component library is a container of components rather than files,
      // so it has no folders -- what the Libraries row makes is a library
      if (t.type == 'kind' && t.kind == 'library')
        return [{name: 'new-lib', label: 'New Library…'}]

      // Folders are the user's own to make and unmake
      if (t.type == 'kind' || t.type == 'dir') {
        if (t.source != 'user') return []

        const items = [{name: 'new-dir', label: 'New Folder…'}]
        if (t.type == 'dir')
          items.push({name: 'ren-dir', label: 'Rename Folder…'},
            {name: 'del-dir', label: 'Delete Folder'})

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
    lengthTitle,
    hoverLength,


    message(msg) {this.$root.message(msg)},
    refresh()    {this.$root.refreshLibs()},


    async reload() {
      try {
        // Folder markers included: an empty folder is nothing but its marker,
        // and the tree is what turns it back into a folder
        this.items = await registry.list({dirs: true})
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


    toggle(key) {
      this.open[key] = !this.open[key]
      localStorage.setItem(OPEN_KEY, JSON.stringify(this.open))
    },


    setSplit(f) {
      this.split = f
      localStorage.setItem(SPLIT_KEY, f)
    },


    // Libraries are not one of the tree's file kinds -- they hold what is
    // LOADED, so this builds their rows itself -- but they take their place in
    // the order like everything else (see MediaRegistry.KINDS).  They used to
    // be appended, which put them last however the order read.
    sourceRows(source, q) {
      const rows = kindRows(this.items, source, {filter: q, isOpen: this.isOpen})
      const libs = this.libRows(source, q)
      if (!libs.length) return rows

      // The first row of the first kind that sorts AFTER libraries; rows come
      // out kind by kind, so that is where these go in front of
      const order = Object.keys(KINDS)
      const after = new Set(order.slice(order.indexOf('library') + 1))
      const at    = rows.findIndex(r => after.has(r.kind))

      return at < 0 ? [...rows, ...libs]
        : [...rows.slice(0, at), ...libs, ...rows.slice(at)]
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
        cursor: this.cursorKey == row.key,
        'drop-into': this.overKey == row.key && !!this.dropTarget(row.key).kind}]
    },


    // A component the library holds explains ITSELF, out of the entry's own
    // file -- the same text it has on the grid and in the palette.  Every other
    // row is a library, a folder or a media item, and what those are is one
    // thing said about the tree.
    rowHelp(row) {
      if (row.type != 'comp') return null
      return {chain: compHelp(row.comp), label: row.label}
    },


    canPick(row) {return row.type == 'item' || row.type == 'comp'},

    // A row the tree opens rather than picks: a source, a kind, a folder, a
    // library, a category.  It is what the arrow beside it is drawn for.
    isBranch(row) {return !this.canPick(row)},


    onRow(row, e) {
      this.cursorKey = row.key
      if (this.canPick(row)) this.pick(row, e)
      else this.toggle(row.key)
    },


    // --- Keyboard ------------------------------------------------------------
    // The tree takes the keyboard when it or its preview is pressed in, so the
    // arrows and Delete are about the cursor here rather than about the grid's
    // selection or a panel editor's (see ui/editorKeys.js, Grid.takeFocus).
    // The two share one focusable box: a press on the preview otherwise left
    // nothing focused, and the grid answers the keys then.  Focusable only for
    // that, so there is no ring around it and no place in the tab order.
    takeFocus() {this.$refs.keys?.focus({preventScroll: true})},


    // Up and down move the cursor over EVERY row -- a folder is something the
    // arrows open, so it cannot be one they step over -- and right and left
    // open and close the one they are on.
    //
    // Without this the keys reached nobody and the list simply scrolled, which
    // moves what you are looking at and not what you are working on.
    onKey(e) {
      const rows = this.rows
      if (!rows.length) return
      const at = rows.findIndex(r => r.key == this.cursorKey)

      switch (e.key) {
      case 'ArrowDown': case 'ArrowUp': {
        e.preventDefault()   // it would scroll the tree as well as move the cursor

        const step = e.key == 'ArrowDown' ? 1 : -1
        const next = at < 0 ? (0 < step ? 0 : rows.length - 1)
          : Math.max(0, Math.min(rows.length - 1, at + step))

        return this.moveCursor(rows[next], e)
      }

      // Right opens the branch the cursor is on, and nothing else: what is
      // already open, or an item, has nothing to open.
      case 'ArrowRight': {
        const row = rows[at]
        if (!row || !this.isBranch(row) || this.isOpen(row.key)) return

        e.preventDefault()
        return this.toggle(row.key)
      }

      // Left goes OUT one level: an open branch closes where it stands, and
      // anything else -- an item, a closed folder -- goes up to its parent and
      // closes that, which is the row it came out of.
      case 'ArrowLeft': {
        const row = rows[at]
        if (!row) return
        e.preventDefault()

        if (this.isBranch(row) && this.isOpen(row.key))
          return this.toggle(row.key)

        const up = this.parentRow(at)
        if (!up) return

        this.moveCursor(up)
        if (this.isOpen(up.key)) this.toggle(up.key)
        return
      }

      // Every item in the cursor's folder -- and never the grid's selection
      // behind it
      case 'a': case 'A':
        if (!(e.ctrlKey || e.metaKey) || typing(e.target)) return
        e.preventDefault()
        e.stopPropagation()
        return this.pickFolder(at)

      // What is picked, as the menu's Delete would -- and never the grid's
      // selection behind it, whoever else is listening
      case 'Delete': case 'Backspace':
        e.preventDefault()
        e.stopPropagation()
        return this.delPicked()
      }
    },


    // Shipped entries and shipped media are read-only, so only the rest goes
    // (see menu).  Components and items are asked about separately: they are
    // deleted from different places.
    async delPicked() {
      const comps = this.pickedComps.filter(p => !p.builtin)
      if (comps.length) await this.delComponents(comps)
      if (this.pickedItems.length) await this.delItems(this.pickedItems)
    },


    // The items of the folder row `at` is in -- or is, where it is an open
    // one -- as a select-all picks them
    pickFolder(at) {
      const rows = this.rows
      const row  = rows[at]
      if (!row) return

      const top   = this.isBranch(row) ? row : this.parentRow(at)
      const depth = top ? top.depth + 1 : 0
      const items = []
      for (let i = top ? rows.indexOf(top) + 1 : 0; i < rows.length; i++) {
        if (top && rows[i].depth <= top.depth) break
        if (rows[i].depth == depth && this.canPick(rows[i])) items.push(rows[i])
      }

      this.pickAll(items)
    },


    // The row a row hangs off: the nearest one above it that is shallower.
    // The tree is drawn flattened, so this is the way back up it (see rows).
    parentRow(at) {
      const rows = this.rows

      for (let i = at - 1; 0 <= i; i--)
        if (rows[i].depth < rows[at].depth) return rows[i]

      return null
    },


    // Where the cursor lands.  A row that can be picked is picked as well --
    // plain replacing the selection, Shift extending it from the anchor, as a
    // click does (see pickList) -- and a branch takes the cursor alone, which
    // means the selection goes with it: an item left highlighted three rows
    // back is what the menu would then act on.  Shift is the exception, since
    // a range it is still extending runs THROUGH the branches between its ends.
    moveCursor(row, e = {}) {
      this.cursorKey = row.key

      if (this.canPick(row)) this.pick(row, {shiftKey: e.shiftKey})
      else if (!e.shiftKey) this.pickOnly(null)

      this.$nextTick(() => this.$refs.tree
        ?.querySelector(`.lt-row[data-key="${CSS.escape(row.key)}"]`)
        ?.scrollIntoView({block: 'nearest'}))
    },


    // A component opens for editing, a project opens as the project, and a
    // sample or a wavetable opens in its editor in the media tab
    onDblClick(row) {
      if (row.type == 'comp') return this.$root.editLibComponent(row.comp)
      if (row.type != 'item') return
      if (row.item.kind == 'project')
        return this.$root.openProjectMedia(row.item.uri)

      panel.openMedia(row.item)
    },


    // --- Drag ----------------------------------------------------------------
    canDrag(row) {
      return row.type == 'comp' ||
        (row.type == 'item' && DROPPABLE.has(row.item.kind))
    },


    // A drag off a row that is already picked takes the whole selection with
    // it; off one that is not, that row becomes the selection.  Components go
    // one at a time: the grid previews a single pending component under the
    // cursor (see onDragStart).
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
      // 'copy', not 'move': the grid names the drop 'copy' and a dropEffect
      // outside effectAllowed kills the drag -- no drop event, nothing added
      e.dataTransfer.effectAllowed = 'copy'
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


    // --- Dropping on the tree ------------------------------------------------
    // Two drags land here.  From the desktop it is files, and the branch under
    // the cursor says which kind and which folder to import into.  From inside
    // the app it is library items, and the branch is where to MOVE them.
    //
    // A move only means anything within one kind, and which kinds are being
    // dragged is the one thing readable during dragover -- the uris are not
    // (see mediaDrag.js).  So that is what decides whether the drop is taken,
    // and the drop itself filters to the items it can actually move.
    moveTarget(key, e) {
      const at = this.dropTarget(key)
      if (!at.kind) return null

      return dragKinds(e).includes(at.kind) ? at : null
    },


    onDragOver(e) {
      if (this.hasFiles(e)) {
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        this.overKey = e.target.closest('.lt-row')?.dataset.key ?? ''
        return
      }

      const key = e.target.closest('.lt-row')?.dataset.key ?? ''

      // Cleared rather than left: dragging on over the shipped library would
      // otherwise keep the highlight on the last branch that would have taken
      // it, which reads as an offer that is no longer there
      if (!this.moveTarget(key, e)) {
        this.overKey = null
        return
      }

      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      this.overKey = key
    },


    onDragLeave(e) {
      if (!this.$el.contains(e.relatedTarget)) this.overKey = null
    },


    async onDrop(e) {
      const key = this.overKey
      this.overKey = null

      if (this.hasFiles(e)) {
        e.preventDefault()
        const {kind, dir} = this.dropTarget(key)

        return this.importInto([...e.dataTransfer.files], kind, dir)
      }

      const at = this.moveTarget(key, e)
      if (!at) return
      e.preventDefault()

      // Only what can move: the shipped library is read-only, and a move keeps
      // an item's kind, so anything else in the drag stays where it is
      const uris = mediaURIs(e).filter(uri =>
        registry.writable(uri) && parse(uri).kind == at.kind)

      if (!uris.length) return this.message('Nothing there to move')

      await this.moveTo(at.kind, at.dir, uris)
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
        if (item) {
          this.pickOnly({key: item.uri, type: 'item', item})
          this.cursorKey = item.uri
        }
      }
    },


    // --- Menu ----------------------------------------------------------------
    // Right-clicking outside the selection replaces it, so what the menu offers
    // is always what is highlighted
    openMenu(e, row) {
      this.target    = row
      this.cursorKey = row.key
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
      case 'history':    this.history(t);                     break
      case 'export':     this.exportItems(this.pickedItems);  break
      case 'del-item':   this.delItems(this.pickedItems);     break
      case 'rename':     this.renameItem(t.item);             break
      case 'move':       this.moving = this.movable;          break
      case 'new-dir':    this.newFolder(t);                   break
      case 'new-lib':    this.newLib();                       break
      case 'ren-dir':    this.renameFolder(t);                break
      case 'del-dir':    this.delFolder(t);                   break
      }
    },


    // A file's or one component's saved versions (see App.fileHistory)
    history(t) {
      if (t.type == 'comp') return this.$root.entryHistory(t.comp.ref)
      this.$root.fileHistory(t.item)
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


    // --- Moving --------------------------------------------------------------
    // Into `dir`, keeping each item's own name.  The one mover: the folder
    // picker and a drag onto a branch both end here, so they cannot come to
    // differ about what a move does.
    //
    // A project holds the uri, so moving breaks a reference to what moved --
    // the same as renaming does.  The error panel's Locate… is what puts one
    // back (see components/ErrorPanel.vue).
    async moveTo(kind, dir, uris) {
      const moved = []

      for (const uri of uris) {
        const path = parse(uri).path
        const dest = joinPath(dir, baseName(path))
        if (dest == path) continue

        try {
          // Null is an overwrite declined, which is a skip and not a failure
          if (await registry.move(uri, dest)) moved.push(baseName(dest))

        } catch (e) {return this.message(`Could not move: ${e.message}`)}
      }

      if (!moved.length) return this.message('Nothing moved')

      this.dropPicks(this.pickedItems.filter(p => uris.includes(p.item.uri)))
      await this.reload()
      this.message(`Moved ${moved.length == 1 ? moved[0] :
        `${moved.length} items`} to ${dir || KINDS[kind].label}`)
    },


    onMoveTo({kind, path}) {
      const rows  = this.moving ?? []
      this.moving = null

      return this.moveTo(kind, path, rows.map(r => r.item.uri))
    },


    // A folder is a prefix, so this re-addresses everything under it in one go
    // (see MediaRegistry.moveDir) -- and asks about what it would land on once,
    // for the folder, rather than once per file in it.
    async renameFolder(row) {
      const {kind, source} = row
      const path = row.dir.path
      const name = await this.$root.prompt(
        {title: 'Rename Folder', label: 'Folder', value: baseName(path)})
      if (!name) return

      const dest = joinPath(dirOf(path), name.replace(/\//g, '-'))
      if (dest == path) return

      try {
        const n = await registry.moveDir(kind, path, dest, source,
          taken => this.$root.confirm({title: 'Replace?', label: 'Replace',
            message: `“${dest}” already holds ${plural(taken.length, 'file')}` +
              ` of the same name.  Replace ${taken.length == 1 ? 'it' :
                'them'}?`}))

        if (n == null) return
        // The folder is its contents, so one that held nothing moved nothing
        if (!n) return this.message('That folder is empty')

        await this.reload()
        this.showRow(dest, kind, source)
        this.message(`Renamed to ${baseName(dest)}`)

      } catch (e) {this.message(`Could not rename: ${e.message}`)}
    },


    // Open down to a folder and put the cursor on it, so what was just renamed
    // is what is selected
    showRow(path, kind, source) {
      let key = `${source}/${kind}`

      for (const part of path.split('/')) {
        this.open[key] = true
        key = `${key}/${part}`
      }

      this.cursorKey = key
    },


    // See mediaRename.js
    async renameItem(item) {
      let dest

      try {
        dest = await renameMedia(item, opts => this.$root.prompt(opts))
        if (!dest) return

      } catch (e) {return this.message(`Could not rename: ${e.message}`)}

      this.dropPicks(this.pickedItems.filter(p => p.item.uri == item.uri))
      await this.reload()
      this.message(`Renamed to ${baseName(dest)}`)
    },


    async newFolder(row) {
      const {kind, dir} = this.dropTarget(row.key)
      if (!kind) return

      const name = await this.$root.prompt(
        {title: 'New Folder', label: 'Folder'})
      if (!name) return

      const path = joinPath(dir, name.replace(/\//g, '-'))

      try {
        await registry.mkdir(kind, path)
      } catch (e) {return this.message(`Could not create: ${e.message}`)}

      if (!this.isOpen(row.key)) this.toggle(row.key)
      await this.reload()
      this.message(`Created folder ${path}`)
    },


    // Everything under it goes with it, which is the one delete that is not
    // simply what is highlighted -- so it says how much that is
    async delFolder(row) {
      const {kind, dir} = this.dropTarget(row.key)
      if (!kind) return

      const under = this.pickedItems.filter(p =>
        p.item.kind == kind && p.item.path.startsWith(`${dir}/`))
      const n = this.items.filter(i => i.source == 'user' && i.kind == kind &&
        !i.dir && i.path.startsWith(`${dir}/`)).length

      if (!await this.$root.confirm({title: 'Delete Folder', label: 'Delete',
        message: `Delete “${row.label}”` +
          (n ? ` and the ${n} item${n == 1 ? '' : 's'} in it?` : '?')})) return

      try {
        await registry.removeDir(kind, dir)
      } catch (e) {return this.message(`Could not delete: ${e.message}`)}

      this.dropPicks(under)
      await this.reload()
      this.message(`Deleted folder ${dir}`)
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


    // The whole media library, in the browser.  What Load does is decided by
    // what was loaded: a project opens, a library file is loaded, a sample or a
    // wavetable opens in its editor, and anything else is shown in the tree.
    // It is also the way in off the disk, through the browser's own Import
    // (see docs/Media_Library.md).
    async onPick(files) {
      this.browsing = null
      const item = files?.[0]
      if (!item) return

      if (item.kind == 'project') return this.$root.openProjectMedia(item.uri)
      if (item.kind == 'library') return this.openLib(item.uri)
      if (!panel.openMedia(item)) this.reveal(item)
    },


    // Open down to an item and put the cursor on it, with nothing filtering
    // it out of sight
    reveal(item) {
      this.query    = ''
      this.kindOnly = null
      this.open[item.source] = true
      this.showRow(item.path, item.kind, item.source)

      this.$nextTick(() => {
        const row = this.rows.find(r => r.key == item.uri)
        if (row) this.moveCursor(row)
      })
    },


    // A library file, loaded in place of one of the same name -- with the
    // media it carried, where it was exported carrying any (see mediaCarry)
    async openLib(uri) {
      try {
        const {lib, blobs} =
          await unpackLibrary(await registry.raw(uri))
        await installBlobs(blobs)

        if (libraries.has(lib?.library) &&
          !await this.$root.confirm({title: 'Replace?', label: 'Replace',
            message: `Replace the loaded “${lib.library}” library?`})) return

        const name = libraries.open(lib)
        const n    = this.$root.relinkLibrary(name)
        this.message(`Opened library ${name}` +
          (n ? ` — updated ${n} instance${n == 1 ? '' : 's'}` : ''))
        this.refresh()

      } catch (err) {this.message(`Error loading library: ${err.message}`)}
    },


    // Into the library, under a name the browser chose.  This used to download
    // a `.skwerl-lib`, which is what Export does -- and Export reaches a
    // built-in library's file as well, which this cannot.
    saveLib(name) {
      this.saving = name
      this.browsing = 'save'
    },


    async onSaveLib(dest) {
      const name = this.saving
      this.browsing = null
      this.saving   = null

      try {
        await registry.write(dest.kind, dest.path,
          JSON.stringify(libraries.toJSON(name), null, 2) + '\n',
          undefined, dest.source)
        this.message(`Saved ${baseName(dest.path)}`)

      } catch (e) {this.message(`Could not save: ${e.message}`)}
    },


    async removeLib(name) {
      if (!await this.$root.confirm({title: 'Remove Library', label: 'Remove',
        message: `Remove the “${name}” library?`})) return

      libraries.remove(name)
      this.dropPicks(this.pickedComps.filter(p => p.comp.ref.lib == name))
      this.refresh()
      this.message(`Removed library ${name}`)
    },


  },
}
</script>


<template lang="pug">
.library-tree(v-help)
  .lt-header
    span.lt-title Media
    .lt-actions
      .fa.fa-folder-open(v-help="'tool.browse'", title="Open the media browser",
        @click="browsing = 'open'")

  SearchBox.lt-search(v-help="'part.search'", v-model="query",
    placeholder="search — name, or kind:curve")

  //- The same strip the gallery draws, so filtering the library looks and
  //- works the same in both (see MediaKinds.vue).  The ref is derived from
  //- where v-help is WRITTEN, so naming it here keeps it this file's.
  MediaKinds.lt-kinds(v-help="'part.kinds'", v-model="kindOnly")

  .lt-split(ref="keys", tabindex="-1", @pointerdown="takeFocus",
    @keydown="onKey")
    .lt-tree(ref="tree", :class="{files: overKey != null}",
      :style="{flexBasis: `${split * 100}%`}",
      @dragenter="onDragOver", @dragover="onDragOver",
      @dragleave="onDragLeave", @drop="onDrop")
      .lt-error(v-if="error") {{error}}
      .lt-empty(v-else-if="!rows.length") Nothing here

      .lt-row(v-for="row in rows", :key="row.key", :data-key="row.key",
        :class="rowClass(row)", v-help="rowHelp(row)",
        :style="{paddingLeft: `${6 + row.depth * 12}px`}",
        :draggable="canDrag(row)", :title="lengthTitle(row.item)",
        @mouseenter="hoverLength(row.item)",
        @click="onRow(row, $event)", @dblclick="onDblClick(row)",
        @contextmenu.prevent.stop="openMenu($event, row)",
        @dragstart="onRowDrag($event, row)", @dragend="onDragEnd")
        span.lt-arrow(v-if="isBranch(row)") {{isOpen(row.key) ? '▾' : '▸'}}
        .fa.lt-icon(v-if="row.icon", :class="row.icon")
        span.lt-label {{row.label}}
        span.lt-tag(v-if="row.type == 'lib' && row.lib.builtin") built-in
        span.lt-count(v-if="row.count != null") {{row.count}}

    PanelDivider(:frac="split", @update:frac="setSplit")

    //- What is picked, looked at.  A library entry is the component itself,
    //- drawn inert, with a live layer over it to catch the double-click that
    //- opens it: `inert` does not dispatch events at all, so a handler on an
    //- ancestor would never hear a press on the face.
    .lt-preview
      template(v-if="sel?.comp")
        CompFace(:key="`${sel.comp.ref.lib}/${sel.comp.ref.name}`",
          :comp="sel.comp", inert)
        .lt-open(title="Double-click to edit this library component",
          @dblclick="$root.editLibComponent(sel.comp)")
      MediaPreview(v-else, :item="sel?.item ?? null", transport)

  PopupMenu(ref="menu", :label="menuLabel", :menu="menu", @select="onMenu")

  //- Which folder to move into: the same gallery, showing folders to pick
  //- from rather than items (see MediaGallery)
  MediaGallery(v-if="moving", mode="folder", :kind="moving[0].item.kind",
    :title="moveTitle", @folder="onMoveTo", @close="moving = null")

  //- ...and the same one again, for the whole library or saving a library file
  MediaGallery(v-if="browsing", :mode="browsing",
    :place="saving ? 'library' : null", :name="saving ?? ''", @pick="onPick",
    @save="onSaveLib", @close="browsing = null; saving = null")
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

    input::placeholder
      color #555

  // The strip itself is MediaKinds.vue; this is only where it sits
  .lt-kinds
    margin 2px 6px 4px

  .lt-split
    flex 1
    display flex
    flex-direction column
    min-height 0

    // Focusable to take the arrow keys (see takeFocus); the list is not a
    // control, so there is nothing to draw a ring around
    &:focus, &:focus-visible
      outline none

  .lt-tree
    flex 0 0 auto
    min-height 0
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

      // Where the arrow keys are.  An outline rather than a fill: the row it is
      // on is usually the selected one as well, and both have to show.
      &.cursor
        box-shadow inset 0 0 0 1px #5ccacb99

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

  .lt-preview
    position relative
    flex 1
    display flex
    min-height 0
    min-width 0

    .lt-open
      position absolute
      inset 0

</style>
