<script>
import Select        from '../components/Select.vue'
import {toolState}   from './panelTools.js'


// Whatever the views inside have put on the toolbar (see ui/panelTools.js).
//
// One renderer, so a tool looks the same wherever it came from and a host adds
// nothing but the tag.  A host's OWN tools stay in its template beside this --
// they are written once and belong to it.
export default {
  name:       'PanelTools',
  components: {Select},
  inject:     {panelTools: {default: null}},


  computed: {
    list() {return this.panelTools?.list ?? []},
  },


  methods: {
    state: toolState,

    onTool(t) {
      if (toolState(t, 'off')) return
      t.act?.()
    },
  },
}
</script>


<template lang="pug">
template(v-for="(t, i) in list", :key="i")
  span.pt-sep(v-if="t.sep")

  Select.pt-sel(v-else-if="t.choices", :modelValue="state(t, 'value')",
    :choices="t.choices", :labels="t.labels", :title="t.title",
    @update:modelValue="t.act")

  button.pt-tool(v-else, :title="t.title",
    :class="{on: state(t, 'on'), off: state(t, 'off')}", @click="onTool(t)")
    i.fa(v-if="t.icon", :class="`fa-${t.icon}`")
    template(v-if="t.label") {{t.label}}
</template>


<style lang="stylus">
// Sized and coloured by the bar it lands on, so one of these on the frame
// editor's toolbar and one on the generic panel's look like what is beside them
.pt-tool
  flex none
  background #2e2e2e
  color #ccc
  border 1px solid #444
  border-radius 3px
  padding 3px 7px
  font-size 13px
  cursor pointer

  &:hover
    background #3a3a3a

  &.on
    background #10242c
    border-color #00ccff
    color #9ef

  &.off
    opacity 0.35
    cursor default
    background #2e2e2e

.pt-sel
  flex none
  width 74px
  height 24px

.pt-sep
  flex none
  width 1px
  align-self stretch
  min-height 16px
  background #333
</style>
