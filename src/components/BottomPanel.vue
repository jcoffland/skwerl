<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import ComponentPalette from './ComponentPalette.vue'
import Inspector        from './Inspector.vue'
import MediaPanel       from './MediaPanel.vue'
import FaceEditor       from './FaceEditor.vue'
import CtrlMapPanel     from './CtrlMapPanel.vue'
import ProjectPanel     from './ProjectPanel.vue'
import ErrorPanel       from './ErrorPanel.vue'
import HistoryPanel     from './HistoryPanel.vue'
import PanelSlot        from '../ui/PanelSlot.vue'
import panel            from './panelState.js'
import {errorCount}     from '../engine/projectErrors.js'
import {KINDS, stemName} from '../engine/MediaRegistry.js'


// The tabbed panel across the bottom of the graph column.  Everything that used
// to be a dialog or a strip of its own lives here: the component palette, the
// inspector for what is selected, a library item open for editing, a
// compound's face, the MIDI mappings, the project's settings -- and whatever
// component view has claimed it (see panelState.js).
//
// It owns no height of its own; the divider above it does.
//
// Panes with something to keep -- a canvas, a scroll position, a decoded clip,
// a live subscription -- are hidden rather than unmounted.  The ones that have
// nothing to keep are built when their tab is picked, which is also what stops
// the MIDI matrix re-rendering on every control message while out of sight.
//
// Which tab is shown follows the selection rather than sitting where it was
// left: the face is what there is to look at while nothing in the compound is
// selected, and the component the moment something is.
export default {
  name: 'BottomPanel',

  components: {ComponentPalette, Inspector, MediaPanel, FaceEditor,
    CtrlMapPanel, ProjectPanel, ErrorPanel, HistoryPanel, PanelSlot},

  inject: {uiEdit: {default: false}},
  emits:  ['edit', 'rename-port', 'rename', 'msg',
    'edit-face'],


  props: {
    graph:       {type: Object, default: () => ({components: {}, connections: []})},
    selectedIds: {type: Array,  default: () => []},
    compound:    {type: Object, default: null},   // the open compound, or null
    // {type, config} while a CLASS's face is being laid out (see App)
    classFace:   {type: Object, default: null},
    components:  {type: Array,  default: () => []},   // palette entries
  },


  data() {return {panel}},


  computed: {
    tabs() {
      const out = [
        {key: 'palette',   label: 'Palette',   icon: 'fa-th'},
        {key: 'inspector', label: 'Inspector', icon: 'fa-info-circle'},
      ]

      // A library item opened for editing, for as long as it is open
      const open = panel.media.open
      if (open)
        out.push({key: 'media', label: stemName(open.path), close: true,
          icon: KINDS[open.kind]?.icon ?? 'fa-folder-open-o'})

      if (this.compound || this.classFace)
        out.push({key: 'face', label: 'Face', icon: 'fa-id-card-o'})

      if (panel.view)
        out.push({...panel.view, key: 'view', close: true})

      out.push({key: 'ctrl',    label: 'Controls', icon: 'fa-sliders'},
        {key: 'project', label: 'Project', icon: 'fa-flag-checkered'},
        {key: 'history', label: 'History', icon: 'fa-history'})

      // Only while there is something wrong, and it goes away with the last of
      // it -- the store is derived from what the graph still asks for, not a
      // log of what once failed (see engine/projectErrors.js)
      if (this.errors)
        out.push({key: 'errors', label: `Errors (${this.errors})`,
          icon: 'fa-exclamation-triangle', warn: true})

      return out
    },


    errors() {return errorCount()},


    // Fall back rather than showing an empty panel: a tab can go away under the
    // user, as the face does on the way out of a compound
    tab() {
      return this.tabs.some(t => t.key == panel.tab) ? panel.tab : 'palette'
    },


    // The face is the compound's own, so it is what to show while nothing inside
    // it is selected -- and while its own elements are what is being selected.
    want() {
      if (this.classFace) return 'face'
      if (this.compound && (this.uiEdit || !this.selectedIds.length))
        return 'face'
      return this.selectedIds.length ? 'inspector' : null
    },


    // Whether the open panel is about what is selected.  Its id is a full path
    // and the selection is local ids, so it is the last segment that is
    // comparable (see uiElement.elCompID).
    viewSelected() {
      const at = panel.view?.id
      return at != undefined &&
        this.selectedIds.includes(at.split('/').pop())
    },


    // Collapsed to nothing, or grown over the graph: see panelState.  Shrink is
    // on so the divider's own 6px comes out of the panel at full height rather
    // than overflowing the column.
    style() {return {flex: `0 1 ${panel.frac * 100}%`}},
  },


  watch: {
    // One rule, re-applied wherever its inputs move
    want:         {immediate: true, handler() {this.applyTab()}},
    selectedIds() {this.applyTab()},

    // ONCE, on the way up from none: a project that loads with missing media
    // says so without being asked.  Not on every resolve pass, and not again
    // afterwards -- the tab stays there to come back to, and taking the panel
    // back off whatever the user went to look at instead is not what
    // "persists" means (Joseph, 2026-09-03).
    errors(now, was) {if (now && !was) panel.setTab('errors')},
  },


  methods: {
    // Picking the palette hands the keyboard to its search box: what you came
    // for is a component by name.  Only on a press -- applyTab() falls back to
    // it on its own, and stealing focus from the grid there would break the
    // keyboard on every deselect.  After the tick that un-hides it: focusing
    // something still `display: none` does nothing.
    onTab(key) {
      panel.setTab(key)
      if (key == 'palette')
        this.$nextTick(() => this.$refs.palette?.focusSearch())
    },


    onClose(key) {
      if (key == 'media') panel.closeMedia()
      else panel.release(panel.view.key)
    },


    applyTab() {
      // A panel already open about what IS selected stays: it is the more
      // specific view of the same thing, and the press that selected it claimed
      // the panel in the same tick (see Grid.openPanel).  One about something
      // else is stale, and gives way.
      if (panel.tab == 'view' && this.viewSelected) return

      if (this.want) panel.setTab(this.want)
      else if (panel.tab == 'face') panel.setTab('palette')
    },
  },
}
</script>


<template lang="pug">
.bottom-panel(:style="style")
  .bp-tabs
    //- A tab's key is what its help is written under.  Not the claimed view's:
    //- that one is a component's own panel, and the component explains it.
    .bp-tab(v-for="t in tabs", :key="t.key",
      :class="{active: tab == t.key, warn: t.warn}",
      v-help="t.key == 'view' ? null : `tab.${t.key}`",
      @click="onTab(t.key)")
      .fa(:class="t.icon")
      span {{t.label}}
      //- A component's own view and an open library item are the tabs you can
      //- put away: the rest are the panel's and are always there to come back to
      .fa.fa-times.bp-close(v-if="t.close", @click.stop="onClose(t.key)")

  .bp-body
    ComponentPalette(ref="palette", v-show="tab == 'palette'",
      :components="components",
      @start-drag="$root.onPaletteStart", @end-drag="$root.onPaletteEnd")

    Inspector(v-show="tab == 'inspector'", :graph="graph",
      :selectedIds="selectedIds", @rename="$emit('rename', $event)",
      @edit-face="$emit('edit-face', $event)", @msg="$emit('msg', $event)")

    MediaPanel(v-show="tab == 'media'", @msg="$emit('msg', $event)")

    //- Keyed so a class face and a compound face never share an instance: the
    //- selection and the zoom are the editor's own, and one carried over would
    //- point at elements the other does not have
    FaceEditor(v-if="compound || classFace", v-show="tab == 'face'",
      :key="classFace ? `class:${classFace.type}` : 'compound'",
      :compound="classFace ? classFace.config : compound",
      :classType="classFace?.type",
      @edit="$emit('edit', $event)", @rename-port="$emit('rename-port', $event)",
      @msg="$emit('msg', $event)")

    //- Kept mounted while it is claimed, not while its tab is on show: a panel
    //- holds a canvas, a scroll position and a live subscription, and going to
    //- the inspector and back must not throw them away.
    .bp-slot(v-if="panel.view", v-show="tab == 'view'")
      PanelSlot(:id="panel.view.id", :comp="panel.view.comp",
        :ui="panel.view.ui", :kind="panel.view.kind")

    CtrlMapPanel(v-if="tab == 'ctrl'")
    ProjectPanel(v-if="tab == 'project'")
    HistoryPanel(v-if="tab == 'history'")
    ErrorPanel(v-if="tab == 'errors'")
</template>


<style lang="stylus">
.bottom-panel
  display flex
  flex-direction column
  min-height 0
  overflow hidden
  background #101010

  .bp-tabs
    display flex
    flex none
    background #0a0a0a
    border-bottom 1px solid #2a2a2a

    .bp-tab
      display flex
      align-items center
      gap 5px
      padding 3px 12px
      font-size 9pt
      color #999
      cursor pointer
      border-bottom 2px solid rgba(#000, 0)
      white-space nowrap

      &:hover
        color #fff

      &.active
        color #5ccacb
        border-color #5ccacb

      // Amber whether or not it is the tab you are on: it is there to be
      // noticed, and the active colour would hide it among the others
      &.warn, &.warn.active
        color #e0a030
        border-color transparent

      &.warn.active
        border-color #e0a030

      > .fa
        font-size 8pt

      .bp-close
        margin-left 2px
        opacity 0.5

        &:hover
          opacity 1

  .bp-body
    flex 1
    display flex
    min-height 0
    min-width 0

  .bp-slot
    flex 1
    display flex
    min-height 0
    min-width 0
</style>
