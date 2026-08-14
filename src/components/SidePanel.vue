<script>
import Input        from './Input.vue'
import FaceEditor   from './FaceEditor.vue'
import LibraryTree  from './LibraryTree.vue'
import CompControls from './CompControls.vue'


// Left panel, in two tabs: the component libraries, and the inspector -- info
// on the current grid selection, its controls laid out generically, plus,
// inside a compound, its FaceEditor.  Face editing is owned by FaceEditor;
// this panel only relays its `edit`/`msg` up.
export default {
  name:       'SidePanel',
  components: {Input, FaceEditor, LibraryTree, CompControls},
  inject:     {compoundPath: {default: ''}},


  props: {
    graph:       {type: Object, default: () => ({components: {}, connections: []})},
    selectedIds: {type: Array,  default: () => []},
    compound:    {type: Object, default: null},   // current compound face, or null
  },


  data() {
    return {
      resetKey: 0,
      tab:      localStorage.getItem('sidePanelTab') || 'library',
    }
  },


  computed: {
    selected() {
      return this.selectedIds
        .map(id => ({id, comp: this.graph.components?.[id],
          cost: this.cost([id])}))
        .filter(x => x.comp)
    },


    // What the whole selection costs together, once there is more than one of
    // them.  Not the sum of the rows above: what they share is counted once.
    total() {
      return this.selected.length < 2
        ? null : this.cost(this.selected.map(s => s.id))
    },


    // The tab actually shown.  With no compound and nothing selected the
    // inspector has nothing in it, so the library takes its place -- coming
    // back out of a subgraph lands there rather than on an empty panel.
    shown() {
      return this.tab == 'inspector' && !this.compound && !this.selected.length
        ? 'library' : this.tab
    },
  },


  watch: {
    // Opening a compound means editing it -- show the face editor.  Not
    // remembered: the pane remounts per level, so persisting this would leave
    // an empty inspector behind on the way back out.
    compound: {immediate: true,
      handler(c) {if (c) this.setTab('inspector', false)}},
  },


  methods: {
    // Ctrl-wheel anywhere in the panel would zoom the browser; the face editor
    // handles its own zoom on the way up.
    onWheel(e) {if (e.ctrlKey) e.preventDefault()},


    // The worker keys these by leaf path, and a compound has no DSP node of its
    // own -- what it costs is what its leaves cost (see voiceStats.js).
    rowsFor(id) {
      const rows = this.$root.voiceStats
      if (!rows) return []

      const full = [this.compoundPath, id].filter(Boolean).join('/')
      if (rows[full]) return [rows[full]]

      const pfx = full + '/'
      return Object.keys(rows).filter(k => k.startsWith(pfx)).map(k => rows[k])
    },


    // Voices and memory for these components.  Buffers are deduped by id, so a
    // sample two Samplers share is counted once however they are selected.
    cost(ids) {
      const rows = ids.flatMap(id => this.rowsFor(id))
      if (!rows.length) return null

      const bufs = new Map()
      let ports  = 0

      for (const r of rows) {
        ports += r.ports
        for (const [id, bytes] of r.bufs) bufs.set(id, bytes)
      }

      let state = 0
      for (const bytes of bufs.values()) state += bytes

      // The widest stands for the group: a compound's leaves can differ, and
      // what a reader wants to know is how wide it gets.
      const wide = rows.reduce((a, b) => b.slots > a.slots ? b : a)
      return {poly: wide.poly, stack: wide.stack, bytes: state + ports}
    },


    voiceText(c) {
      const n = c.poly * c.stack
      return 1 < c.stack ? `${n} (${c.poly} x ${c.stack} stacked)` : `${n}`
    },


    byteText(n) {
      if (n < 1024)        return `${n} B`
      if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`
      return `${(n / (1024 * 1024)).toFixed(1)} MiB`
    },


    setTab(tab, remember = true) {
      this.tab = tab
      if (remember) localStorage.setItem('sidePanelTab', tab)
    },


    rename(oldId, newId) {
      newId = String(newId ?? '').trim()
      if (newId == oldId) return

      if (!newId || this.graph.components[newId]) {
        if (newId) this.$emit('msg', `Name "${newId}" already in use`)
        this.resetKey++            // revert the input to the current id
        return
      }

      this.$emit('rename', {oldId, newId})
    },
  },
}
</script>


<template lang="pug">
.side-panel(@contextmenu.prevent="", @wheel="onWheel")
  .sp-tabs
    .sp-tab(:class="{active: shown == 'library'}",
      @click="setTab('library')") Library
    .sp-tab(:class="{active: shown == 'inspector'}",
      @click="setTab('inspector')") Inspector

  LibraryTree(v-show="shown == 'library'")

  template(v-if="shown == 'inspector'")
    .sp-selected
      .sp-empty(v-if="!selected.length") No selection
      .sp-item(v-for="s in selected", :key="s.id")
        .sp-row
          span.sp-label Type
          span.sp-value {{s.comp.type}}
        .sp-row
          span.sp-label Name
          Input.sp-name(:key="`${s.id}:${resetKey}`", :modelValue="s.id",
            @change="rename(s.id, $event)")
        .sp-row(v-if="s.cost")
          span.sp-label Voices
          span.sp-value {{voiceText(s.cost)}}
        .sp-row(v-if="s.cost")
          span.sp-label Memory
          span.sp-value {{byteText(s.cost.bytes)}}
        CompControls(:id="s.id", :comp="s.comp")

      .sp-item(v-if="total")
        .sp-row
          span.sp-label Selection
          span.sp-value {{byteText(total.bytes)}}

    FaceEditor(v-if="compound", :compound="compound",
      @edit="$emit('edit', $event)", @rename-port="$emit('rename-port', $event)",
      @msg="$emit('msg', $event)")
</template>


<style lang="stylus">
.side-panel
  flex-shrink 0
  display flex
  flex-direction column
  background #141414
  border-right 1px solid #3a3a3a
  overflow hidden

  .sp-tabs
    display flex
    flex-shrink 0
    border-bottom 1px solid #3a3a3a
    background #0e0e0e

    .sp-tab
      flex 1
      padding 4px 0
      text-align center
      font-size 9pt
      color #aaa
      cursor pointer
      border-bottom 2px solid rgba(#000, 0)

      &:hover
        color #fff

      &.active
        color #5ccacb
        border-color #5ccacb

  .sp-selected
    flex 1
    overflow auto
    padding 10px

    .sp-empty
      color #666
      font-size 9pt
      text-align center
      padding 20px

    .sp-item
      margin-bottom 12px
      padding-bottom 10px
      border-bottom 1px solid #2a2a2a

      .sp-row
        display flex
        align-items center
        gap 8px
        margin-bottom 4px

        .sp-label
          width 72px
          font-size 8pt
          color #888
          text-transform uppercase

        .sp-value
          font-size 10pt
          color #ddd

        .sp-name
          flex 1
          text-align left
          color #ddd
          background #000
          border 1px solid #3a3a3a
          border-radius 3px
</style>
