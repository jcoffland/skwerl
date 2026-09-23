<script>
import MediaPreview   from './MediaPreview.vue'
import MediaKinds     from './MediaKinds.vue'
import ProgressDialog from './ProgressDialog.vue'
import Dialog         from './Dialog.vue'
import pickList       from './pickList.js'
import registry, {KINDS, parseQuery, parse, joinPath, stemName, dirOf}
  from '../engine/MediaRegistry.js'
import {sources, kindRows, matches} from '../engine/mediaTree.js'
import {placeOf, recall, recallKind, remember} from '../engine/mediaPlaces.js'
import {saveFormats, formatOf, withExt, AUDIO} from '../engine/mediaFormats.js'
import {startMediaDrag} from './mediaDrag.js'
import {DROPPABLE}      from '../engine/mediaDrop.js'
import {exportMedia, transcodeMedia} from '../engine/mediaSave.js'
import {importFiles, ACCEPT} from '../engine/mediaImport.js'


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


export default {
  name:       'MediaGallery',
  components: {MediaPreview, MediaKinds, ProgressDialog, Dialog},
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
      if (this.saving) return 'Save to Library'
      const one = this.spot.kinds.length == 1 && KINDS[this.spot.kinds[0]]

      return one ? one.label : 'Library'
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
          {filter: q, isOpen: this.isOpen, dirsOnly: true})
        if (!kids.length) continue

        out.push({key: source, depth: 0, type: 'source', label, source})
        out.push(...kids)
      }

      return out
    },


    // A search spans the library -- what the place offers of it -- otherwise
    // show what the tree has selected
    files() {
      if (!this.searching) return (this.node?.files ?? []).slice(0, LIMIT)

      const kind = this.kindOnly ?? this.query.kind

      return this.shown.filter(i => matches(i, this.query.text) &&
        (!kind || i.kind == kind) &&
        (!this.placeKinds || this.placeKinds.includes(i.kind)) &&
        (!this.writeOnly || registry.writable(i.uri))).slice(0, LIMIT)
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


    // --- Formats -------------------------------------------------------------
    fmt() {return this.fmts.find(f => f.id == this.fmtID) ?? this.fmts[0]},


    // The Type dropdown is drawn only where there is a choice: one form is the
    // usual case and a select with one option in it is furniture
    typed() {return 1 < this.fmts.length},


    // Export and Transcode ask what to write, so they need every picked item to
    // be the same sort of thing -- and only audio can be turned into anything
    // else at all (see engine/mediaTranscode.js)
    audioPicks() {
      return !!this.picks.length && this.picks.every(f => AUDIO.has(f.kind))
    },


    // A transcode that would write what is already there is a copy under
    // another name, which is not what the button means
    canTranscode() {
      return this.audioPicks && this.typed &&
        this.picks.some(f => !f.path.toLowerCase().endsWith(this.fmt?.ext))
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
    // The kind on show decides what can be written, so the Type list follows
    // the tree rather than the caller
    'node.kind': {immediate: true, handler() {this.loadFormats()}},

    // Selecting in open mode is also choosing what an export would act on
    picks() {if (!this.saving) this.loadFormats()},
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


    // Anything at all: the first branch with files in it.  Choosing a folder,
    // an empty one is as good a place to land as any -- it may be the very one
    // just made.
    first() {
      for (const row of this.rows) {
        if (row.type != 'kind' && row.type != 'dir') continue

        const node = this.under(row)
        if (node.files.length || this.writeOnly)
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
      // A dialog of ours is up -- a prompt, or the progress an encode reports
      // into -- and the keys are its own
      if (this.busy || this.working) return
      if (e.target.tagName == 'INPUT' && e.key != 'Escape') return

      if (e.key == 'Escape') {
        e.preventDefault()
        e.stopPropagation()          // don't let it exit the subgraph too
        return this.cancel()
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

      const has = this.fmts.find(f => file.path.toLowerCase().endsWith(f.ext))
      if (has) this.fmtID = has.id
    },


    // What the kind on show can be written as.  Asked of the browser for audio,
    // so it is re-read whenever the tree moves to another kind.
    async loadFormats() {
      const kind = this.node?.kind ?? this.picks[0]?.kind ?? this.spot.kinds[0]
      if (!kind) return

      const list = this.formats ?? await saveFormats(kind, 48000, 2, this.doc)
      this.fmts  = list

      // In open mode the selection says what Export would be acting on, so the
      // format it already IS is the one offered: a plain copy costs no encode
      const at   = !this.saving && this.picks[0]?.path
      const want = this.format && list.find(f => f.id == this.format)

      this.fmtID = (want ?? (at ? formatOf(list, at) : list[0]))?.id ?? null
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
      }

      inp.click()
    },


    // Out to disk, encoding on the way where a format was chosen.  The only
    // door to the disk there is now: the wave editor's own file picker is gone
    // and this is what replaced it (see docs/File_Access.md).
    onExport() {
      const fmt  = this.audioPicks && this.typed ? this.fmt : null
      const pick = this.picks.length == 1

      // Already that format, so there is nothing to encode: the bytes the
      // library holds are the bytes that land
      return this.run('Exporting', (file, opts) =>
        exportMedia(file.uri,
          !fmt || formatOf(this.fmts, file.path) == fmt ? null : fmt,
          {...opts, pick}))
    },


    // ...and the same encode back into the library: another copy of this audio
    // in another form.  Beside the original, which is what a transcode means --
    // somewhere else is a Save.
    onTranscode() {
      const fmt = this.fmt

      return this.run('Transcoding', async (file, opts) => {
        const path = stemName(file.path) + fmt.ext
        const dest = {source: registry.defaultSource, kind: file.kind,
          path: joinPath(this.folder(file), path)}

        if (await registry.exists(dest.kind, dest.path, dest.source) &&
          !await this.ask('Replace?',
            `“${dest.path}” is already here.  Replace it?`, 'Replace')) return

        await transcodeMedia(file.uri, dest, fmt, opts)
      })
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
    input.mg-filter(v-help="'part.search'", v-model="filter",
      placeholder="search…", spellcheck="false")

  .mg-body
    .mg-tree(v-help="'part.tree'")
      //- Only where the place takes more than one kind: with one there is
      //- nothing to choose between (see MediaKinds.vue)
      MediaKinds.mg-kinds(v-if="strip", v-help="'part.kinds'",
        :kinds="strip", v-model="kindOnly")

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
        .mg-grid(v-help="'part.grid'")
          .mg-msg(v-if="loading") Loading…
          .mg-msg(v-else-if="error") {{error}}
          .mg-msg(v-else-if="!files.length") Nothing here
          .mg-card(v-for="f in files", :key="f.uri", :draggable="canDrag(f)",
            :class="{selected: isPicked(f)}",
            @click="saving ? useSlot(f) : choose(f, $event)",
            @dblclick="loadOne(f)", @dragstart="onDrag($event, f)")
            MediaPreview(:item="f", lazy,
              :folder="searching ? folder(f) : ''")

  template(#footer)
    //- The caller's own controls, wherever they came from: the footer draws
    //- them and nothing here knows what they mean (Joseph, 2026-09-13)
    slot(name="tools")

    template(v-if="saving")
      input.mg-name(v-help="'part.name'", ref="nameInput", v-model="saveName",
        spellcheck="false", placeholder="name", @keyup.enter="commitSave")
    span.mg-sel(v-else) {{footing}}

    //- One dropdown for both directions: what a save writes, and what an
    //- export or a transcode turns the selection into (see mediaFormats.js)
    select.mg-type(v-help="'part.type'",
      v-if="typed && (saving || audioPicks)", v-model="fmtID")
      option(v-for="f in fmts", :key="f.id", :value="f.id") {{f.label}}

    button.cancel-button(v-help="'tool.new-folder'", :inert="!canWrite()",
      @click="newFolder",
      title="Make a folder under the one selected") New Folder…
    template(v-if="mode == 'open'")
      button.cancel-button(v-help="'tool.import'", @click="onImport",
        title="Import a file from disk into the library") Import…
      button.cancel-button(v-help="'tool.export'",
        :inert="!picks.length || working", @click="onExport",
        title="Write the selected items out to disk") Export…
      button.cancel-button(v-help="'tool.transcode'", v-if="canTranscode",
        :inert="working", @click="onTranscode",
        title="Write another copy into the library, in this format") Transcode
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

  .mg-kinds
    margin 0 6px 4px
    position sticky
    top 0
    background #111
    z-index 1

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

.mg-type
  background #1a1a1a
  border 1px solid #3a3a3a
  border-radius 3px
  color #e0e0e0
  font-size 12px
  padding 4px 6px
</style>
