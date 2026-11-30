<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Dialog       from './Dialog.vue'
import MediaPreview from './MediaPreview.vue'
import MediaGallery from './MediaGallery.vue'
import ViewBar      from './ViewBar.vue'
import pickList     from './pickList.js'
import viewOrder    from './viewOrder.js'
import itemMenu     from './itemMenu.js'
import bandPick     from './bandPick.js'
import {plain}      from '../ui/banks.js'
import {saveMediaTo, savableFor} from '../engine/mediaSave.js'
import {parse, baseName} from '../engine/MediaRegistry.js'
import {sizeText}   from '../engine/mediaTree.js'

// Arrow keys move the pick; up/down are resolved to a row at use
const STEPS = {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -2, ArrowDown: 2}

// What the banks can be SHOWN in order of: they keep their numbers (see
// viewOrder.js)
const ORDERS = {
  bank: {label: 'Bank', cmp: (a, b) => a.i - b.i},
  name: {label: 'Name', cmp: () => 0},
  size: {label: 'Size', cmp: (a, b) => a.size - b.size},
}

const ascending = list => list.slice().sort((a, b) => a - b)


// A component's banks, a tile or a row each, drawn as the media browser draws
// its kind, ordered and picked as files are there (see viewOrder, pickList).  It holds nothing: the banks
// and every change to them are the host's (see ui/banks.js), each one step in
// the host's undo.  The tile picked last is heard -- the component plays it,
// nothing committed, and marked ▶ -- and Close makes it the bank on show;
// Cancel puts back the one that was.  The order shown is only a view: a bank
// is dragged to another place in bank order, first to last.  What can be done
// with the picked is on a right-click and its keys, as in the media browser
// (see itemMenu.js).
//
// The host is a bank holder with an adapter: `bankView(bank)`, what a tile is
// drawn from -- `{data, clip}` as a file would be read, or `{uri, index}`, the
// file and item a reference names; `readBanks(uris)`, the banks in files;
// `banksComp(list, {carry})`, what a list of them saves as, with the data
// they refer to carried in it where asked; and `mediaPlace`, where its files
// are.  A holder of references says so, `bankRefs`, and how big a bank is,
// `bankSize(bank)`, which is its file's size (see ui/nesBank.js,
// ui/xferBank.js).
export default {
  name:       'BanksDialog',
  components: {Dialog, MediaPreview, MediaGallery, ViewBar},
  mixins:     [pickList, viewOrder, itemMenu, bandPick],
  orders:     ORDERS,
  viewKey:    'banksOrder',
  emits:      ['close'],

  props: {host: {type: Object, required: true}},


  // `browsing` is the gallery's mode while it is up: adding, or saving
  // `saving`, the banks -- with what they refer to carried in, `carry`;
  // `dropAt` is the gap a dragged tile would land in; `sizes` each bank's
  data() {
    return {browsing: null, saving: [], carry: false, dropAt: -1, busy: false,
      sizes: []}
  },


  computed: {
    banks()    {return this.host.banks},
    heard()    {return this.focusKey ?? this.host.onShow},
    movable()  {return this.order == 'bank' && !this.desc},

    // Each bank as shown, the one heard marked in its name: a picture has no
    // corner every kind leaves free
    tiles() {
      return this.banks.map((b, i) => {
        const name = b?.name ?? ''
        const view = this.host.bankView(b)
        const mark = i == this.heard ? '▶ ' : ''
        return {i, name, size: this.sizes[i] ?? 0, view,
          given: view.data ? view : null, index: view.index ?? 0,
          item: {name: `${mark}${i + 1}. ${name || 'untitled'}`, uri: view.uri}}
      })
    },

    shown()    {return this.ordered(this.tiles)},
    pickable() {return this.shown.map(t => t.i)},

    // What can be done with the picked, and the keys that do it
    menu() {
      const n = this.picks.length
      if (!n) return []

      const many = (word, k = n) => k < 2 ? word : `${word} ${k}`
      return [
        ...n == 1 ? [{name: 'rename', label: 'Rename…', key: 'F2',
          act: () => this.rename()}] : [],
        {name: 'copy', label: many('Copy'), key: 'Ctrl-D',
          act: () => this.copy()},
        {name: 'save', label: `${many('Save')}…`, key: 'Ctrl-S',
          act: () => this.save(false)},
        {name: 'delete', label: many('Delete'), key: 'Delete',
          act: () => this.del()},
      ]
    },


    // What a save is called before anything is typed: the bank's own name,
    // where it is one
    saveName() {
      const one = this.saving.length == 1 && this.banks[this.saving[0]]
      return one?.name || this.host.comp?.name || 'banks'
    },
  },


  // Measured as they change -- in place, as an edit changes them -- a
  // reference's being its file's, read from the store
  watch: {banks: {deep: true, immediate: true, handler() {this.measure()}}},


  mounted() {
    document.addEventListener('keydown', this.onKey, true)
    this.$refs.dialog.open().then(() => this.finish(false))
    this.pickOnly(this.host.onShow)
  },


  // Torn down with its host, the worker is not left playing a pick
  unmounted() {
    document.removeEventListener('keydown', this.onKey, true)
    this.finish(false)
  },


  methods: {
    pickKey(i) {return i},
    size(n)    {return sizeText(n)},


    // What a file of each alone would be, or for a reference its file
    async measure() {
      const banks = this.banks
      const sizes = await Promise.all(banks.map(async b => {
        if (this.host.bankSize) return this.host.bankSize(b)
        const comp = await this.host.banksComp([plain(b)])
        return new Blob([savableFor(comp.type).data(comp)]).size
      }))
      if (banks == this.banks) this.sizes = sizes
    },


    // --- Picking -------------------------------------------------------------
    choose(i, e) {
      this.pick(i, e)
      this.hear()
    },


    // The pick, played by the component and nowhere committed.  Again after
    // every edit, which sends the worker what is committed.
    hear() {this.host.hostPreview([['set', this.host.shownAt, this.heard]])},


    // `n` from `from` picked, the first heard: what an edit has just put in
    pickRun(from, n) {
      this.picks     = Array.from({length: n}, (_, i) => from + i)
      this.anchorKey = this.focusKey = from
      this.hear()
    },


    // Close keeps the pick on show; Cancel, or the frame's ×, puts the one
    // on show back in the worker
    finish(keep) {
      if (this.done) return
      this.done = true

      if (keep) this.host.setBank(this.heard)
      else this.host.hostPreview([['set', this.host.shownAt, this.host.onShow]])
      this.$emit('close')
    },


    onKey(e) {
      if (this.browsing || this.busy || this.menuOpen()) return
      if (/^(INPUT|SELECT)$/.test(e.target.tagName) && e.key != 'Escape') return
      if (this.menuKey(e)) return

      const ctrl = e.ctrlKey || e.metaKey
      const act  =
        e.key == 'Escape' ? () => this.finish(false) :
        e.key == 'Enter'  ? () => this.finish(true) :
        ctrl && e.key.toLowerCase() == 'a' ? () => this.pickAll(this.pickable) :
        STEPS[e.key] ? () => this.move(STEPS[e.key]) : null
      if (!act) return

      e.preventDefault()
      e.stopPropagation()           // not the grid's, nor the subgraph's
      act()
    },


    // Along the order shown; up/down by a row
    move(step) {
      const list = this.pickable
      const at   = list.indexOf(this.focusKey)

      if (Math.abs(step) != 1) step = Math.sign(step) * this.columns()
      const next = at < 0 ? (0 < step ? 0 : list.length - 1) : at + step

      this.choose(list[Math.max(0, Math.min(list.length - 1, next))])
      this.$nextTick(() => this.$refs.grid.querySelector('.mg-item.selected')
        ?.scrollIntoView({block: 'nearest'}))
    },


    // --- Edits ---------------------------------------------------------------
    // From the library: every bank in every file picked, after the last
    async addFiles(files) {
      this.browsing = null
      const list = await this.host.readBanks(files.map(f => f.uri))
      if (!list?.length) return

      this.pickRun(this.host.insertBanks(list,
        list.length == 1 ? 'add bank' : `add ${list.length} banks`,
        {fill: true}), list.length)
    },


    copy() {
      const list = ascending(this.picks).map(i => plain(this.banks[i]))
      if (!list.length) return

      this.pickRun(this.host.insertBanks(list,
        list.length == 1 ? 'duplicate bank' : `duplicate ${list.length} banks`),
      list.length)
    },


    // More than one is asked about.  What is picked after is what took the
    // first one's place.
    async del() {
      const idx = ascending(this.picks)
      const n   = idx.length
      if (!n) return

      if (1 < n) {
        this.busy = true
        const ok  = await this.$root.confirm({title: 'Delete banks?',
          message: `${n} banks will be deleted.`, label: 'Delete'})
        this.busy = false
        if (!ok) return
      }

      const left = this.banks.length - n
      this.host.deleteBanks(idx, n == 1 ? 'delete bank' : `delete ${n} banks`)
      this.pickRun(Math.min(idx[0], Math.max(0, left - 1)), 1)
    },


    // The one picked, by the name asked for
    async rename() {
      const i    = this.focused
      const name = await this.prompt({title: 'Rename', label: 'Name',
        value: this.banks[i]?.name ?? ''})
      if (name != null) this.host.renameBank(i, name)
    },


    pickName(i) {return `${i + 1}. ${this.banks[i]?.name || 'untitled'}`},


    // --- Reordering ----------------------------------------------------------
    // A tile dragged takes the picks with it where it is one of them, else
    // only itself
    onDrag(e, i) {
      if (!this.isPicked(i)) this.choose(i)
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData('text/x-skwerl-bank', '')
    },


    // The gap nearer the pointer: before the tile, or after it -- above or
    // below, a row
    onOver(e, i) {
      const r = e.currentTarget.getBoundingClientRect()
      this.dropAt = i + (this.list ? r.top + r.height / 2 < e.clientY
        : r.left + r.width / 2 < e.clientX)
    },


    onDrop() {
      const at = this.dropAt
      this.dropAt = -1
      if (at < 0) return

      const moving = ascending(this.picks)
      const set    = new Set(moving)
      const rest   = [...this.banks.keys()].filter(i => !set.has(i))
      const k      = rest.filter(i => i < at).length
      const order  = [...rest.slice(0, k), ...moving, ...rest.slice(k)]
      if (order.every((v, i) => v == i)) return

      this.host.orderBanks(order)
      this.picks     = moving.map((_, j) => k + j)
      this.anchorKey = k
      this.focusKey  = order.indexOf(this.focusKey)
      this.hear()
    },


    // --- Saving --------------------------------------------------------------
    save(all) {
      this.saving   = ascending(all ? this.pickable : this.picks)
      this.browsing = 'save'
    },


    async onSave(dest) {
      this.browsing = null

      try {
        const list = this.saving.map(i => plain(this.banks[i]))
        const comp = await this.host.banksComp(list, {carry: this.carry})
        const uri  = await saveMediaTo(comp, dest)
        this.$root.message(`Saved ${baseName(parse(uri).path)}`)

      } catch (e) {
        this.$root.alert({title: 'Could not save', message: e.message})
      }
    },
  },
}
</script>


<template lang="pug">
Dialog.banks-dialog(ref="dialog", v-help, icon="th-large", title="Banks")
  .bd-main
    .mg-bar
      span {{banks.length}} bank{{banks.length == 1 ? '' : 's'}}
      ViewBar(v-model:list="list", v-model:order="order", v-model:desc="desc",
        :orders="orders")

    .mg-scroll.scroller(@pointerdown="onBandDown")
      .mg-grid(ref="grid", :class="{list}")
        .mg-band(v-if="band", :style="bandStyle")
        .mg-head(v-if="list")
          span.mg-num Bank
          span Name
          span.mg-num Size
        .mg-item(v-for="t in shown", :key="t.i", :draggable="movable",
          :class="{selected: isPicked(t.i), before: dropAt == t.i,\
            after: dropAt == banks.length && t.i == banks.length - 1}",
          @click="choose(t.i, $event)", @dblclick="finish(true)",
          @dragstart="onDrag($event, t.i)",
          @dragover.prevent="movable && onOver($event, t.i)",
          @drop.prevent="onDrop", @dragend="dropAt = -1",
          @contextmenu.prevent.stop="openMenu($event, t.i)")
          template(v-if="list")
            span.mg-num
              span.bd-shown(v-if="t.i == heard", title="The bank heard") ▶
              | {{t.i + 1}}
            span.mg-file {{t.name || 'untitled'}}
            span.mg-num {{size(t.size)}}
          MediaPreview(v-else, :item="t.item", :given="t.given",
            :index="t.index", :sized="false")

  template(#footer)
    button.cancel-button(v-help="'tool.add'", @click="browsing = 'open'",
      title="Add banks from the library, after the last")
      .fa.fa-folder-open
      label Add…
    button.cancel-button(v-help="'tool.delete'", :inert="!picks.length",
      @click="del", title="Delete the picked banks")
      .fa.fa-trash
      label Delete
    button.cancel-button(v-help="'tool.save'", :inert="!picks.length",
      @click="save(false)", title="Save the picked banks as one file")
      .fa.fa-floppy-o
      label Save…
    button.cancel-button(v-help="'tool.save'", @click="save(true)",
      title="Save every bank as one file")
      .fa.fa-floppy-o
      label Save All…
    button.cancel-button(@click="finish(false)",
      title="Put the bank on show back")
      .fa.fa-times
      label Cancel
    button.accept-button(@click="finish(true)",
      title="Keep the picked bank on show")
      .fa.fa-check
      label Close

  PopupMenu(ref="menu", :label="menuLabel", :menu="menu", @select="onMenu")
  MediaGallery(v-if="browsing", :mode="browsing", :place="host.mediaPlace",
    :name="saveName", @pick="addFiles", @save="onSave",
    @close="browsing = null")
    //- What the banks refer to, written into the file so it stands alone
    template(v-if="host.bankRefs && browsing == 'save'", #tools)
      label.bd-carry(v-help="'part.carry'",
        title="Write the tables or audio the banks refer to into the file")
        input(type="checkbox", v-model="carry")
        span Include the data
</template>


<style lang="stylus" scoped>
@import './mediaGrid.styl'

// The shared frame (see Dialog.vue), sized as the gallery is
.banks-dialog
  width 82vw
  max-width none
  height 76vh
  max-height none

  :deep(.dialog-content)
    display flex
    padding 0
    overflow hidden

.bd-main
  display flex
  flex-direction column
  flex 1
  min-width 0
  min-height 0
  background #111

// A bank's number, name and size
.mg-grid.list .mg-item, .mg-grid.list .mg-head
  grid-template-columns 4em minmax(0, 1fr) 6em

.mg-grid
  .mg-item
    position relative

    // Where a drag would land: beside a tile, above or below a row
    &.before
      box-shadow -4px 0 0 #00ccff

    &.after
      box-shadow 4px 0 0 #00ccff

  &.list .mg-item
    &.before
      box-shadow 0 -2px 0 #00ccff inset

    &.after
      box-shadow 0 2px 0 #00ccff inset

  .bd-shown
    margin-right 4px
    font-size 9px
    color var(--button-on-ink)

.bd-carry
  display flex
  align-items center
  gap 4px
  color #aaa
  font-size 12px
  white-space nowrap
  cursor pointer

  input
    margin 0

</style>
