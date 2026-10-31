<script>
import MediaPreview   from './MediaPreview.vue'
import MediaKinds     from './MediaKinds.vue'
import ProgressDialog from './ProgressDialog.vue'
import Dialog         from './Dialog.vue'
import PopupMenu      from './PopupMenu.vue'
import SearchBox      from './SearchBox.vue'
import pickList       from './pickList.js'
import registry, {KINDS, parseQuery, parse, format, joinPath, stemName, dirOf,
  isSampleDoc, tree} from '../engine/MediaRegistry.js'
import {sources, kindRows, matches} from '../engine/mediaTree.js'
import {placeOf, recall, recallKind, remember} from '../engine/mediaPlaces.js'
import {saveFormats, formatOf, withExt, AUDIO} from '../engine/mediaFormats.js'
import {sizeText, count} from '../engine/mediaTree.js'
import {lengthTitle, hoverLength} from './mediaLength.js'
import {startMediaDrag} from './mediaDrag.js'
import {DROPPABLE}      from '../engine/mediaDrop.js'
import {exportMedia, transcodeMedia} from '../engine/mediaSave.js'
import {importFiles, ACCEPT} from '../engine/mediaImport.js'
import {canMove, renameMedia} from './mediaRename.js'
import {isFTM}       from '../engine/nesFile.js'
import {ftiOfFTM}    from '../algo/famitracker.js'


// The one file dialog.  Opening, saving and picking a folder are the same three
// questions -- which library, which folder, which name -- so they are the same
// dialog in three modes rather than four dialogs that disagree (see
// docs/File_Access.md).
//
// The media tree as a gallery: the same rows the left panel builds, drawn as a
// folder list beside a grid of previews.
//
//  - `open`   selecting auditions, picking commits.  Emits `pick` with every
//             selected item; what a holder of a list does with more than one is
//             its own (see ui/mediaHolder.js).
//  - `save`   a name, a Type where the kind has more than one form, and the
//             folder the tree is on.  Emits `save` with a DESTINATION and
//             writes nothing: that is what lets an eight gigabyte export stream
//             into the place this chose.
//  - `folder` the user's own library only, `folder` emitted with the one
//             chosen.  It is how an item is moved (see LibraryTree).
//
// Where it opens is a `place` -- a purpose, not a folder -- and where you were
// last in that place is remembered (see engine/mediaPlaces.js).  Disk is never
// first: every save and every open starts in the library you write to.
//
// A caller may put controls of its own in the footer through the `tools` slot.
// The footer DISPLAYS them; their state and their meaning stay the caller's
// (Joseph, 2026-09-13).

// Arrow keys move the selection; up/down are resolved to a row at use
const STEPS = {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -2, ArrowDown: 2}

// A folder or a search can hold thousands of items; each tile costs a decode
const LIMIT = 400

// What the grid can be ordered by.  Ties go by name, so the order is stable.
const byName = (a, b) =>
  a.name.localeCompare(b.name, undefined, {numeric: true})
const ORDERS = {
  name:  {label: 'Name',     cmp: byName},
  mtime: {label: 'Modified', cmp: (a, b) => (a.mtime ?? 0) - (b.mtime ?? 0)},
  size:  {label: 'Size',     cmp: (a, b) => (a.size ?? 0) - (b.size ?? 0)},
}

// ...and how it was last ordered and drawn, which is how you browse rather
// than something about any one place
const ORDER_KEY = 'mediaOrder'
const keptOrder = () => {
  try {return JSON.parse(localStorage.getItem(ORDER_KEY)) || {}}
  catch (e) {return {}}
}

// Which forms a file can be turned into, where it has more than one: audio is
// encoded, a wavetable written as the other of its two (see mediaSave).  A
// sample DOCUMENT is not audio -- it names some.
const convertOf = f => f.kind == 'wavetable' ? 'wavetable'
  : AUDIO.has(f.kind) && !isSampleDoc(f.path) ? 'audio' : null


export default {
  name:       'MediaGallery',
  components: {MediaPreview, MediaKinds, ProgressDialog, Dialog, PopupMenu,
    SearchBox},
  mixins:     [pickList],


  props: {
    mode:  {type: String, default: 'open'},   // open | save | folder
    place: {type: String, default: null},     // what this browser is FOR
    kind:  {type: String, default: null},     // ...or a bare kind as its own
    src:   {type: String, default: null},     // uri already loaded, to open at
    name:  {type: String, default: ''},       // what a save is called by default
    // ...and which FORM it is saved in, where the caller knows: a kind can hold
    // more than one and the dialog would otherwise offer the first (see
    // engine/mediaFormats.saveFormats).  The name it puts up and the overwrite
    // it warns about both follow the form, so a caller that writes one thing
    // and lets the dialog name another warns about the wrong file.
    format: {type: String, default: null},
    title: {type: String, default: null},

    // Whether what is being saved is a DOCUMENT and not audio, which is then the
    // one form offered (see engine/mediaFormats.saveFormats).  The caller says
    // so because the dialog cannot tell: a sample is a sample.
    doc:   {type: Boolean, default: false},

    // ...or the forms outright, where the caller is writing something the
    // kind's own list does not describe -- a Bounce writes a WAV, whatever
    // else the machine could encode (see engine/mediaFormats.WAV)
    formats: {type: Array, default: null},

    // A SWITCH on what Load MEANS, as the words beside it: "Replace audio" for
    // a sample that is a document, where opening a file and putting another one
    // under the edits you already have are two different things.  Blank for the
    // callers that have only one meaning.
    //
    // A checkbox and not a second button: there is still one act here -- choose
    // a file and accept -- and two accept buttons made it read as two
    // (Joseph, 2026-09-23).  What it MEANS is the caller's; `pick` carries
    // whether it was ticked.
    alt:   {type: String, default: ''},
  },

  emits: ['pick', 'save', 'folder', 'audition', 'close'],


  data() {
    const kept = keptOrder()

    return {
      items:    [],
      node:     null,     // what the grid shows: a kind or a folder
      nodeKey:  null,     // ...and the tree row it came from
      open:     {},
      filter:   '',
      kindOnly: null,     // narrowed within the place, by the icon strip
      saveName: '',
      fmts:     [],       // what the kind on show can be written as
      fmtID:    null,
      error:    null,
      loading:  true,
      busy:     false,    // a dialog of our own is up over this one
      working:  false,    // ...or an encode is running
      useAlt:   false,    // ...and whether Load means the caller's other thing
      orders:   ORDERS,
      order:    ORDERS[kept.by] ? kept.by : 'name',
      desc:     !!kept.desc,
      list:     kept.view == 'list',   // rows with sizes, or previews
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
    this.saveName = this.name

    try {
      await this.fetch()
    } catch (e) {
      this.error = `No media library (${e.message})`
    }

    this.loading = false
    this.start()

    // The name is what a save is about, so it is what has the keyboard --
    // selected, so typing over it replaces the suggestion
    if (this.saving) this.$nextTick(() => this.$refs.nameInput?.select())
  },


  unmounted() {document.removeEventListener('keydown', this.onKey, true)},


  computed: {
    // What this browser is FOR: which kinds it offers and where it opens
    spot()    {return placeOf(this.place, this.kind)},
    saving()  {return this.mode == 'save'},
    folders() {return this.mode == 'folder'},

    // Saving and moving both pick somewhere to WRITE, so only a library that
    // can be written to is offered
    writeOnly() {return this.saving || this.folders},


    heading() {
      if (this.title) return this.title
      if (this.saving) return 'Save file'
      const one = this.spot.kinds.length == 1 && KINDS[this.spot.kinds[0]]

      return one ? one.label : 'Media Browser'
    },


    searching() {return !!this.filter.trim()},


    query() {return parseQuery(this.filter)},


    // The kinds the strip offers.  A place restricting to one is already the
    // answer, so there is nothing to choose between and no strip is drawn.
    strip() {return 1 < this.spot.kinds.length ? this.spot.kinds : null},


    // ...and what the tree is limited to.  Only where the place restricts: an
    // unplaced browser is the whole library, and there its empty kinds are the
    // noise the rule in kindRows exists to keep out.
    //
    // Choosing somewhere to WRITE is the exception and always names them: a
    // kind with nothing in it yet still needs a branch, or the first thing ever
    // saved of that kind would have nowhere to go.
    placeKinds() {
      return this.writeOnly ||
        this.spot.kinds.length < Object.keys(KINDS).length
        ? this.spot.kinds : null
    },


    // The library without the folder markers, which exist to be turned back
    // into folders (see MediaRegistry.tree) and are not items
    shown() {return this.items.filter(i => !i.dir)},


    // Tree rows.  The kind level stays even with one kind: it is what shows
    // that the same table exists built-in and in the user's own library.
    rows() {
      const q   = {...this.query, kinds: this.placeKinds,
        kind: this.kindOnly ?? this.query.kind}
      const out = []

      for (const {source, label} of sources()) {
        if (this.writeOnly && !registry.store(source).writable) continue

        const kids = kindRows(this.items, source,
          {filter: q, isOpen: this.isOpen, dirsOnly: true, libraries: true})
        if (!kids.length) continue

        out.push({key: source, depth: 0, type: 'source', label, source})
        out.push(...kids)
      }

      return out
    },


    // A search spans the library -- what the place offers of it -- otherwise
    // show what the tree has selected
    files() {
      const kind = this.kindOnly ?? this.query.kind
      const all  = !this.searching ? this.node?.files ?? []
        : this.shown.filter(i => matches(i, this.query.text) &&
          (!kind || i.kind == kind) &&
          (!this.placeKinds || this.placeKinds.includes(i.kind)) &&
          (!this.writeOnly || registry.writable(i.uri)))

      // Ordered before the cap, so the newest are the ones shown when there
      // are more than fit.  A copy: the node's list is the tree's own.
      const cmp  = ORDERS[this.order].cmp
      const sign = this.desc ? -1 : 1

      return [...all].sort((a, b) => sign * (cmp(a, b) || byName(a, b)))
        .slice(0, LIMIT)
    },


    // The folders in the one on show, first and by name whatever the files are
    // ordered by: they have no size or time of their own to order by.  None
    // while searching, which lists files wherever they are.
    dirs() {
      if (this.searching) return []
      return [...this.node?.dirs ?? []].sort(byName)
    },


    // Whether there is a parent to go back up to: not at a kind's root, which
    // is the top of what the grid navigates, and not while searching
    up() {return !this.searching && !!this.node?.path},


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


    // --- Formats -------------------------------------------------------------
    // What a save writes: the caller's form where it names one, else the
    // kind's first.  There is no choosing it here -- another form is Export's
    // and Transcode's (see engine/mediaFormats.js).
    fmt() {return this.fmts.find(f => f.id == this.fmtID) ?? this.fmts[0]},


    // Export and Transcode ask what to write, so every picked item has to be
    // the same sort of thing, and one that has more than one form
    convert() {
      const to = this.picks.length ? convertOf(this.picks[0]) : null
      return to && this.picks.every(f => convertOf(f) == to) ? to : null
    },


    // One at a time, and only what nothing holds the address of
    canRename() {return this.picks.length == 1 && canMove(this.picks[0])},


    // What a file offers, all of it acting on the whole selection.  None where
    // choosing a folder: the grid there only shows what is in it.
    menu() {
      const n    = this.picks.length
      const verb = (word, k) => k < 2 ? word : `${word} ${k}`
      const del  = this.picks.filter(f => f.source == 'user').length
      const out  = []

      if (!n || this.folders) return out
      if (!this.saving) out.push({name: 'load', label: 'Load'})
      if (this.canRename) out.push({name: 'rename', label: 'Rename…'})
      out.push({name: 'export', label: `${verb('Export', n)}…`})
      if (this.convert)
        out.push({name: 'transcode', label: `${verb('Transcode', n)}…`})
      if (this.picks.every(f => isFTM(f.path)))
        out.push({name: 'extract', label: 'Extract instruments'})
      if (del) out.push({name: 'delete', label: verb('Delete', del)})

      return out
    },


    menuLabel() {
      const n = this.picks.length
      return n < 2 ? this.picks[0]?.name : `${n} selected`
    },


    // Where a save would land.  Null until there is a folder and a name, which
    // is what the Save button is inert on.
    dest() {
      const name = this.saveName.trim()
      if (!this.canWrite() || !name) return null

      return {source: this.node.source, kind: this.node.kind,
        path: joinPath(this.node.path, withExt(name, this.fmt, this.fmts))}
    },
  },


  watch: {
    order() {this.keepOrder()},
    desc()  {this.keepOrder()},
    list()  {this.keepOrder()},

    // The kind on show decides what can be written, so the Type list follows
    // the tree rather than the caller
    'node.kind': {immediate: true, handler() {this.loadFormats()}},

    // A kind picked that the folder on show is not: go to the first place
    // that has some, rather than leave the grid on a folder filtered away
    kindOnly(kind) {if (kind && this.node?.kind != kind) this.first()},
  },


  methods: {
    lengthTitle,
    hoverLength,


    isOpen(key)   {return this.searching || !!this.open[key]},


    keepOrder() {
      localStorage.setItem(ORDER_KEY, JSON.stringify({by: this.order,
        desc: this.desc, view: this.list ? 'list' : 'grid'}))
    },


    size(n)     {return sizeText(n ?? 0)},
    inside(d)   {
      const n = count(d)
      return `${n} item${n == 1 ? '' : 's'}`
    },
    kindIcon(f) {return KINDS[f.kind]?.icon},
    stamp(t) {
      return t ? new Date(t).toLocaleString(undefined,
        {dateStyle: 'short', timeStyle: 'short'}) : ''
    },

    pickKey(file) {return file.uri},


    // What is IN a folder: its own files, and its folders to go into.  A
    // search is what reaches across them (see files).
    under(row) {
      const {kind, source} = row
      const node = row.type == 'kind' ? tree(row.files) : row.dir

      return {kind, source, path: node.path, files: node.files,
        dirs: node.dirs}
    },


    // Into a folder shown in the grid, as picking its row in the tree does --
    // or back out of this one, to its parent
    openDir(dir) {this.showDir(this.node.source, this.node.kind, dir.path)},
    openUp()     {this.openDir({path: dirOf(this.node.path)})},


    // Where this browser opens.  The first of these that resolves:
    //
    //   1. the item already loaded
    //   2. where this PLACE was last, folders and all
    //   3. the place's own folder -- yours first, then the shipped one
    //   4. where this KIND was last, under whatever place
    //   5. the first branch of the library that has anything in it
    //
    // Never disk first, which is what it used to do: SOURCES lists `disk`
    // before `user` and this took the first row with files in it, so every
    // Open in the app landed in shipped media (see docs/File_Access.md).
    start(src = this.src) {
      const at   = src && parse(src)
      const kind = this.spot.kinds[0]

      if (at && this.showDir(at.source, at.kind, dirOf(at.path))) {
        const file = this.items.find(i => i.uri == src)
        if (file) this.pickOnly(file)
        return
      }

      if (this.goBack(recall(this.spot))) return

      if (this.spot.dir)
        for (const source of [registry.defaultSource, 'disk'])
          if (this.showDir(source, kind, this.spot.dir)) return

      if (this.goBack(recallKind(this.spot))) return

      this.first()
    },


    // Somewhere this browser was before.  The folders it had open go back
    // first, since the row being looked for may be under one of them.
    goBack(was) {
      if (!was?.at) return false
      this.open = {...was.open}

      return this.showDir(was.at.source, was.at.kind, was.at.path)
    },


    // Anything at all: the first branch with something in it.  Choosing a folder,
    // an empty one is as good a place to land as any -- it may be the very one
    // just made.
    first() {
      for (const row of this.rows) {
        if (row.type != 'kind' && row.type != 'dir') continue

        const node = this.under(row)
        if (node.files.length || node.dirs.length || this.writeOnly)
          return this.select(node, row.key)
      }
    },


    // Expand down to a folder and show it; '' is the kind's own root.  False
    // where there is no such node -- a remembered folder since deleted, or a
    // place whose shipped folder does not exist in this library.
    showDir(source, kind, path) {
      let key = `${source}/${kind}`

      for (const part of path ? path.split('/') : []) {
        this.open[key] = true
        key = `${key}/${part}`
      }

      const row = this.rows.find(r => r.key == key)
      if (row) this.select(this.under(row), row.key)

      return !!row
    },


    // Only a container navigates.  The tree holds nothing else, but a guard
    // here is cheaper than trusting that to stay true.
    onRow(row) {
      if (row.type != 'kind' && row.type != 'dir') return
      this.open[row.key] = !this.open[row.key]
      this.select(this.under(row), row.key)
    },


    // Every move is where this place was, so coming back here comes back here.
    // Written on the way rather than on close: a gallery is dismissed with
    // Escape as often as with a button, and one that forgot on Escape would
    // forget most of the time.
    select(node, key) {
      this.node    = node
      this.nodeKey = key

      remember(this.spot,
        {source: node.source, kind: node.kind, path: node.path}, this.open)
    },


    // A result's folder, for tiles shown outside the folder they live in
    folder(file) {return dirOf(file.path)},


    onKey(e) {
      // A dialog of ours is up -- a prompt, the progress an encode reports
      // into, the file menu -- and the keys are its own
      if (this.busy || this.working || this.$refs.menu?.isOpen()) return
      if (/^(INPUT|SELECT)$/.test(e.target.tagName) && e.key != 'Escape') return

      if (e.key == 'Escape') {
        e.preventDefault()
        e.stopPropagation()          // don't let it exit the subgraph too
        return this.cancel()
      }

      // Every file in the folder on show, where more than one can be opened
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() == 'a') {
        e.preventDefault()
        e.stopPropagation()
        if (!this.writeOnly) this.pickAll(this.files)
        return
      }

      if (e.key == 'Enter' && (this.writeOnly || this.sel)) {
        e.preventDefault()
        e.stopPropagation()
        if (this.folders) return this.moveHere()

        return this.saving ? this.commitSave() : this.load()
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
      this.$nextTick(() => this.$el.querySelector('.mg-item.selected')
        ?.scrollIntoView({block: 'nearest'}))
    },


    columns() {
      if (this.list) return 1

      const grid = this.$el.querySelector('.mg-grid')
      const card = grid?.querySelector('.mg-item')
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


    // `alt` says the caller's switch was ticked; the gallery does not know what
    // it means (see the `alt` prop)
    load() {
      if (this.picks.length)
        this.$emit('pick', this.picks, this.useAlt ? 'alt' : '')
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
      // Saving, a double click is the slot AND the decision -- the same pair of
      // clicks that opens a file overwrites one
      if (this.saving) return this.commitSave()

      if (!this.isPicked(file)) this.pickOnly(file)
      this.load()
    },


    // --- Saving --------------------------------------------------------------
    // Picking an existing tile aims the write at it, name and type both: the
    // grid in save mode is a list of the slots there are to overwrite
    useSlot(file) {
      this.pickOnly(file)             // ...and it highlights, as a slot picked
      this.saveName = stemName(file.path)

      // ...unless the type picked already writes it: two can share one
      // extension, an NES preset and its banks
      const has = this.fmts.find(f => file.path.toLowerCase().endsWith(f.ext))
      if (has && has.ext != this.fmt?.ext) this.fmtID = has.id
    },


    // What the kind on show can be written as.  Asked of the browser for audio,
    // so it is re-read whenever the tree moves to another kind.
    async loadFormats() {
      const kind = this.node?.kind ?? this.picks[0]?.kind ?? this.spot.kinds[0]
      if (!kind) return

      const list = this.formats ?? await saveFormats(kind, 48000, 2, this.doc)
      const want = this.format && list.find(f => f.id == this.format)

      this.fmts  = list
      this.fmtID = (want ?? list[0])?.id ?? null
    },


    // The destination, not the write.  Whoever asked for this dialog owns the
    // bytes -- a wave editor streams eight gigabytes into the slot chosen here
    // and there was never a Blob to hand over (see docs/File_Access.md).
    async commitSave() {
      const dest = this.dest
      if (!dest) return

      if (await registry.exists(dest.kind, dest.path, dest.source) &&
        !await this.ask('Replace?',
          `“${dest.path}” is already here.  Replace it?`, 'Replace')) return

      this.$emit('save', {...dest, format: this.fmt})
    },


    // A question of our own, over this dialog.  `busy` is what hands it the
    // keyboard: ours is on the document in capture and would answer first.
    async ask(title, message, label) {
      this.busy = true
      const yes = await this.$root.confirm({title, message, label})
      this.busy = false

      return yes
    },


    // --- Folders -------------------------------------------------------------
    // What a folder can be made in, saved into and moved into: a library that
    // can be written to, where a kind's root is a folder like any other.
    // Built-in is what shipped.
    canWrite() {
      return !!this.node && registry.store(this.node.source).writable
    },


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
    // Bring files in from the desktop.  They are imported into the library
    // rather than read straight into the component: a project stores only the
    // uri, so a file that never landed here could not be found again on the
    // next load.
    //
    // Into the folder on show, and as the kind it is on show as -- dropping
    // onto a branch of the tree means the same thing (see mediaImport).  An mp3
    // is a sample like any other; turning one into a wav is Transcode.
    onImport() {
      const one    = this.placeKinds?.length == 1 ? this.placeKinds[0] : null
      const inp    = document.createElement('input')
      inp.type     = 'file'
      inp.multiple = true
      inp.accept   = one ? KINDS[one].exts.join(',') : ACCEPT

      inp.onchange = async () => {
        const into = this.canWrite() ? this.node : null
        const {added, errors} = await importFiles([...inp.files],
          into?.kind ?? one, into?.path ?? '')

        this.error = errors.length ? errors.join('; ') : null
        await this.reload(added[0])

        // What was brought in to open is opened: Import is only offered here
        // in open mode, and choosing it a second time is a step for nothing
        const got = added.map(uri => this.items.find(i => i.uri == uri))
          .filter(Boolean)
        if (got.length) this.$emit('pick', got, this.useAlt ? 'alt' : '')
      }

      inp.click()
    },


    // Only the user's own: what shipped is read-only.  One question for the
    // lot, named where it is one thing.
    async onDelete() {
      const del = this.picks.filter(f => f.source == 'user')
      const msg = del.length == 1 ? `Delete “${del[0].name}”?`
        : `Delete ${del.length} items?`
      if (!del.length || !await this.ask('Delete', msg, 'Delete')) return

      try {
        for (const f of del) await registry.remove(f.uri)
      } catch (e) {this.error = `Could not delete: ${e.message}`}

      this.dropPicks(del)
      await this.fetch()
      this.refreshNode()
    },


    // Under another name, in the same folder (see mediaRename.js).  `busy` hands
    // the prompt the keyboard, as it does for New Folder.
    async onRename() {
      const file = this.picks[0]
      if (!this.canRename) return

      this.busy = true
      let dest

      try {dest = await renameMedia(file, opts => this.$root.prompt(opts))}
      catch (e) {this.error = `Could not rename: ${e.message}`}
      finally {this.busy = false}

      if (!dest) return

      this.error = null
      await this.fetch()
      this.refreshNode()

      const uri = format(file.source, file.kind, dest)
      this.pickOnly(this.items.find(i => i.uri == uri) ?? null)
    },


    // --- The file menu -------------------------------------------------------
    // Right-clicking outside the selection replaces it, so what the menu offers
    // is always what is highlighted -- and saving, a tile is a slot, so picking
    // one aims the save at it as a click does
    openMenu(e, file) {
      if (this.folders) return

      if (!this.isPicked(file))
        if (this.saving) this.useSlot(file)
        else this.pickOnly(file)

      this.$refs.menu.open(e)
    },


    onMenu(item) {
      switch (item.name) {
      case 'load':      return this.load()
      case 'rename':    return this.onRename()
      case 'export':    return this.onExport()
      case 'transcode': return this.onTranscode()
      case 'extract':   return this.onExtract()
      case 'delete':    return this.onDelete()
      }
    },


    // Which form to write, a button each (see ConfirmDialog).  The list is the
    // PICKS' kind's, not the tree's: a search shows files of any kind.
    // `except` leaves out what every one of them already is.
    async askFormat(title, except = false) {
      const all  = await saveFormats(this.picks[0].kind)
      const list = except ? all.filter(f => !this.picks.every(p =>
        formatOf(all, p.path).id == f.id)) : all
      if (!list.length) return null

      this.busy = true
      const id  = await this.$root.$refs.confirmDialog.open({title,
        message: 'Write it as which type?',
        buttons: [...list.map(f => ({name: f.id, label: f.label})),
          {name: '', label: 'Cancel'}]})
      this.busy = false

      return list.find(f => f.id == id) ?? null
    },


    // Out to disk, encoding on the way where a form was chosen.  The only
    // door to the disk there is now: the wave editor's own file picker is gone
    // and this is what replaced it (see docs/File_Access.md).
    async onExport() {
      let fmt = null
      if (this.convert && !(fmt = await this.askFormat('Export'))) return

      const pick = this.picks.length == 1
      const all  = fmt && await saveFormats(this.picks[0].kind)

      // Already that format, so there is nothing to encode: the bytes the
      // library holds are the bytes that land.  By id: each list is built anew.
      return this.run('Exporting', (file, opts) =>
        exportMedia(file.uri,
          !fmt || formatOf(all, file.path).id == fmt.id ? null : fmt,
          {...opts, pick}))
    },


    // ...and the same back into the library: another copy in another form.
    // Beside the original, which is what a transcode means -- somewhere else is
    // a Save.
    async onTranscode() {
      const fmt = this.convert && await this.askFormat('Transcode', true)
      if (!fmt) return

      return this.run('Transcoding', async (file, opts) => {
        if (file.path.toLowerCase().endsWith(fmt.ext)) return

        const path = stemName(file.path) + fmt.ext
        const dest = {source: registry.defaultSource, kind: file.kind,
          path: joinPath(this.folder(file), path)}

        if (await registry.exists(dest.kind, dest.path, dest.source) &&
          !await this.ask('Replace?',
            `“${dest.path}” is already here.  Replace it?`, 'Replace')) return

        await transcodeMedia(file.uri, dest, fmt, opts)
      })
    },


    // A FamiTracker module's 2A03 instruments, each as a `.fti` with the DPCM
    // it plays, into a folder beside it named for it (see algo/famitracker.js)
    async onExtract() {
      let wrote = 0

      await this.run('Extracting', async file => {
        const files = ftiOfFTM(await registry.bytes(file.uri))
        const dir   = joinPath(this.folder(file), stemName(file.path))

        for (const f of files) {
          const path = joinPath(dir, f.name.replace(/[/\\]/g, '-') + '.fti')

          if (await registry.exists('nes', path, registry.defaultSource) &&
            !await this.ask('Replace?',
              `“${path}” is already here.  Replace it?`, 'Replace')) continue

          await registry.write('nes', path, new Blob([f.bytes]), undefined,
            registry.defaultSource)
          wrote++
        }
      })

      const s = wrote == 1 ? '' : 's'
      this.$root.message(`Extracted ${wrote} instrument${s}`)
    },


    // One job per picked item, with the progress the encode reports and a way
    // to stop it.  The dialog is opened once for the run rather than per file:
    // eight takes exported is one job to the person watching it.
    async run(what, job) {
      const prog = this.$refs.progress
      const at   = this.picks.slice()

      this.working = true
      prog.open(`${what}…`)

      try {
        for (let i = 0; i < at.length; i++) {
          const file = at[i]
          prog.set(i / at.length, `${what} ${file.name}`)

          await job(file, {stopped: () => prog.stopped(),
            onProgress: f => prog.set((i + f) / at.length)})

          if (prog.stopped()) break
        }

        this.error = null

      } catch (e) {
        if (e.name != 'AbortError') this.error = `Could not: ${e.message}`

      } finally {
        this.working = false
        prog.close()
        await this.fetch()
        this.refreshNode()
      }
    },


    // The grid draws the node's own list, so anything that writes has to build
    // it again -- a transcode's output is in `items` but not yet in the folder
    // the grid is showing
    refreshNode() {
      const row = this.rows.find(r => r.key == this.nodeKey)
      if (row) this.node = this.under(row)
    },


    // Folder markers included: they are what the tree makes an empty folder
    // out of, and it is the tree that sorts them back out (MediaRegistry.tree).
    //
    // Narrowed at the registry only where the place takes one kind; a place
    // taking several reads the library and narrows in `rows`, since the filter
    // there is one kind at a time.
    async fetch() {
      const one = this.placeKinds?.length == 1 ? this.placeKinds[0] : null
      this.items = await registry.list({...(one ? {kind: one} : {}), dirs: true})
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
Dialog.media-gallery(ref="dialog", v-help)
  template(#header)
    h2
      .fa(:class="saving ? 'fa-floppy-o' : 'fa-folder-open'")
      span {{heading}}
    //- Only where the place takes more than one kind: with one there is
    //- nothing to choose between (see MediaKinds.vue)
    MediaKinds.mg-kinds(v-if="strip", v-help="'part.kinds'",
      :kinds="strip", v-model="kindOnly")
    SearchBox.mg-filter(v-help="'part.search'", v-model="filter",
      placeholder="search…")

  .mg-body
    .mg-tree(v-help="'part.tree'")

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

        .mg-view(v-help="'part.view'")
          .fa.fa-th(:class="{on: !list}", title="Previews",
            @click="list = false")
          .fa.fa-list(:class="{on: list}", title="List", @click="list = true")

        .mg-order(v-help="'part.order'")
          select(v-model="order", title="What the tiles are ordered by")
            option(v-for="(o, key) in orders", :key="key", :value="key")
              | {{o.label}}
          .fa(:class="desc ? 'fa-sort-amount-desc' : 'fa-sort-amount-asc'",
            :title="desc ? 'Descending' : 'Ascending'", @click="desc = !desc")

      //- The scroller and the grid are separate elements on purpose: a grid
      //- that is also the flex/overflow box ends up sizing its rows to the
      //- space available instead of scrolling
      .mg-scroll.scroller
        //- One set of items drawn two ways: previews, or rows whose columns
        //- line up because every row takes the same template
        .mg-grid(v-help="list ? 'part.list' : 'part.grid'",
          :class="{list, searching}")
          .mg-msg(v-if="loading") Loading…
          .mg-msg(v-else-if="error") {{error}}
          .mg-msg(v-else-if="!files.length && !dirs.length && !up") Nothing here
          template(v-else-if="list")
            .mg-head
              span
              span Name
              span(v-if="searching") Folder
              span.mg-num Size
              span Modified
          //- Folders open on a double-click, as a file loads on one.  The way
          //- back up comes first, below the kind's own root only.
          .mg-item.mg-folder(v-if="up", title="Up to the parent folder",
            @dblclick="openUp")
            template(v-if="list")
              .fa.fa-level-up
              span.mg-file ..
              span
              span
            template(v-else)
              .fa.fa-level-up.mg-big
              span.mg-file ..

          .mg-item.mg-folder(v-for="d in dirs", :key="d.path",
            :title="d.path", @dblclick="openDir(d)")
            template(v-if="list")
              .fa.fa-folder
              span.mg-file {{d.name}}
              span.mg-num {{inside(d)}}
              span
            template(v-else)
              .fa.fa-folder.mg-big
              span.mg-file {{d.name}}

          .mg-item(v-for="f in files", :key="f.uri", :draggable="canDrag(f)",
            :class="{selected: isPicked(f)}",
            :title="list ? lengthTitle(f) : null",
            @mouseenter="list && hoverLength(f)",
            @click="saving ? useSlot(f) : choose(f, $event)",
            @dblclick="loadOne(f)", @dragstart="onDrag($event, f)",
            @contextmenu.prevent.stop="openMenu($event, f)")
            template(v-if="list")
              .fa(:class="kindIcon(f)")
              span.mg-file {{f.name}}
              span.mg-dir(v-if="searching") {{folder(f)}}
              span.mg-num {{size(f.size)}}
              span {{stamp(f.mtime)}}
            MediaPreview(v-else, :item="f", lazy, :sized="false",
              :folder="searching ? folder(f) : ''")

  template(#footer)
    //- The caller's own controls, wherever they came from: the footer draws
    //- them and nothing here knows what they mean (Joseph, 2026-09-13)
    slot(name="tools")

    template(v-if="saving")
      input.mg-name(v-help="'part.name'", ref="nameInput", v-model="saveName",
        spellcheck="false", placeholder="name", @keyup.enter="commitSave")
    span.mg-sel(v-else) {{footing}}

    button.cancel-button(v-help="'tool.new-folder'", :inert="!canWrite()",
      @click="newFolder",
      title="Make a folder under the one selected") New Folder…
    button.cancel-button(v-if="mode == 'open'", v-help="'tool.import'",
      @click="onImport",
      title="Import files from disk into the library and open them") Import…
    button.cancel-button(@click="cancel") Cancel
    button.accept-button(v-if="folders", :inert="!canWrite()",
      @click="moveHere") Move Here
    button.accept-button(v-else-if="saving", :inert="!dest",
      @click="commitSave") Save
    template(v-else)
      //- What Load means, where the caller offers a choice about it
      label.mg-alt(v-if="alt", :title="alt")
        input(type="checkbox", v-model="useAlt")
        span {{alt}}
      button.accept-button(:inert="!picks.length", @click="load") Load

  ProgressDialog(ref="progress")
  PopupMenu(ref="menu", :label="menuLabel", :menu="menu", @select="onMenu")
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

// Beside the search it narrows along with.  Room of its own around each icon:
// in the left panel the strip is stretched across the column, here nothing
// stretches it.
.mg-kinds
  margin-right 10px
  gap 4px

  :deep(.mk-kind)
    padding 4px 7px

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
    color #a80

  .mg-view
    display flex
    gap 8px

    .fa
      cursor pointer

      &.on
        color #5ccacb

  .mg-view
    margin-left auto

  .mg-order
    display flex
    align-items center
    gap 6px

    select
      background #1a1a1a
      border 1px solid #3a3a3a
      border-radius 3px
      color #ccc
      font-size 11px

    .fa
      cursor pointer

      &:hover
        color #fff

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

  .mg-item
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

  // A folder, as a tile: its name under a folder where a preview would be
  &:not(.list) .mg-folder
    flex-direction column
    align-items center
    justify-content center
    gap 8px
    color #999
    font-size 12px

    .mg-big
      font-size 48px
      margin 0
      color #5ccacb99

    .mg-file
      max-width 90%
      overflow hidden
      text-overflow ellipsis
      white-space nowrap

  // A table: every row on the one template, so the columns line up whatever
  // the file.  The folder column is there only while searching, where a
  // result can come from anywhere.
  &.list
    display flex
    flex-direction column
    gap 0

    .mg-item, .mg-head
      display grid
      grid-template-columns 14px minmax(0, 1fr) 6em 11em
      align-items center
      gap 10px
      padding 3px 8px
      font-size 12px
      white-space nowrap

    &.searching .mg-item, &.searching .mg-head
      grid-template-columns 14px minmax(0, 1fr) minmax(0, 14em) 6em 11em

    .mg-head
      position sticky
      top 0
      z-index 1
      background #111
      color #777
      border-bottom 1px solid #2a2a2a

    .mg-item
      background none
      border 0
      border-radius 0
      color #bbb

      // Every other row, folders counted in, so a line is easy to follow
      // across to its size and time
      &:nth-child(even of .mg-item):not(.selected):not(:hover)
        background #161616

      &:hover
        background #1c1c1c

      &.selected
        background #00ccff33
        color #fff

      .fa
        font-size 10px
        opacity 0.7

    .mg-file, .mg-dir
      overflow hidden
      text-overflow ellipsis

    .mg-dir
      color #678

    .mg-num
      text-align right

// The caller's switch on what Load means, beside it
.mg-alt
  display flex
  align-items center
  gap 4px
  color #aaa
  font-size 12px
  white-space nowrap
  cursor pointer

  input
    accent-color #cf0f76
    margin 0

// Sits in the shared footer, which pushes the buttons right on its own
.mg-sel
  flex 1
  color #999
  font-size 11px
  white-space nowrap
  overflow hidden
  text-overflow ellipsis

// ...and what takes its place while saving: the name is the question, so it
// gets the room the status line had
.mg-name
  flex 1
  min-width 0
  background #1a1a1a
  border 1px solid #3a3a3a
  border-radius 3px
  color #e0e0e0
  font-size 12px
  padding 4px 6px
</style>
