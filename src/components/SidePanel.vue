<script>
import Input      from './Input.vue'
import FaceEditor from './FaceEditor.vue'


// Left panel: info on the current grid selection (top) and, when inside a
// compound, its FaceEditor (bottom).  Face editing is owned by FaceEditor; this
// panel only relays its `edit`/`msg` up.
export default {
  name:       'SidePanel',
  components: {Input, FaceEditor},


  props: {
    graph:       {type: Object, default: () => ({components: {}, connections: []})},
    selectedIds: {type: Array,  default: () => []},
    compound:    {type: Object, default: null},   // current compound face, or null
  },


  data() {return {resetKey: 0}},


  computed: {
    selected() {
      return this.selectedIds
        .map(id => ({id, comp: this.graph.components?.[id]}))
        .filter(x => x.comp)
    },
  },


  methods: {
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
.side-panel(@contextmenu.prevent="")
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
          width 44px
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
