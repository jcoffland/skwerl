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
        .map(id => ({id, comp: this.graph.components?.[id]}))
        .filter(x => x.comp)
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
        CompControls(:id="s.id", :comp="s.comp")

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
