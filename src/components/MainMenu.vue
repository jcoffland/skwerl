<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import {dismissOn} from '../ui/dismiss.js'

// The menu, as a list rather than as markup repeated once an entry.  The action
// is the entry's identity: it is what the press sends, what App switches on,
// and -- being the one name the entry already has -- the section its help is
// written under (see help/vHelp.js).  So Render on this menu and Render on the
// bar answer with one text, because they do one thing.
//
// `dead` is read live, so an entry that cannot be used right now is dimmed and
// inert.
const ITEMS = [
  {action: 'new-project',      icon: 'file',        label: 'New',
    hotkey: 'Ctrl-N'},
  {action: 'open-project',     icon: 'folder-open', label: 'Open',
    hotkey: 'Ctrl-O'},
  // What no tab has open: work left unsaved in a tab closed since
  {action: 'recover-project',  icon: 'life-ring',   label: 'Recover…'},
  // Nothing to write is nothing to do: Save writes back over the project with
  // no questions asked, so an unchanged one has no save in it (Joseph,
  // 2026-09-13).  Save As stays live -- that is how a copy is made.
  {action: 'save-project',     icon: 'save',        label: 'Save',
    hotkey: 'Ctrl-S', dead: root => !root.modified && !root.share},
  {action: 'save-project-as',  icon: 'book',        label: 'Save As…',
    hotkey: 'Ctrl-Shift-S'},
  // Back to what was last saved, which only a saved project has
  {action: 'revert-project',   icon: 'history',     label: 'Revert',
    dead: root => !root.modified || !root.projectURI},
  // Every copy of a library entry brought up to what the entry is now
  {action: 'upgrade-all',      icon: 'arrow-circle-up', label: 'Upgrade All'},
  {action: 'compact-project',  icon: 'compress',    label: 'Compact…'},
  {sep: true},
  // The pairs that are always a FILE.  Everything else opens and saves in the
  // library (see docs/Media_Library.md).
  {action: 'import-project',   icon: 'upload',      label: 'Import Project…'},
  {action: 'export-project',   icon: 'download',    label: 'Export Project…'},
  {action: 'export-space',     icon: 'download',    label: 'Export Workspace…'},
  {action: 'import-space',     icon: 'upload',      label: 'Import Workspace…'},
  {sep: true},
  {action: 'render-song',      icon: 'forward',     label: 'Render Song…',
    dead: root => root.render.on},
  {action: 'open-settings',    icon: 'cog',         label: 'Settings'},
  {action: 'open-about',       icon: 'question-circle', label: 'About Skwerl'},
  {sep: true},
  {action: 'clear-history',    icon: 'eraser',      label: 'Wipe history',
    dead: root => !root.undoState.any},
]


export default {
  name: 'MainMenu',

  // One area with the bar it drops out of: the menu and the buttons beside it
  // are one thing to explain (see src/help/en/ui/MenuBar.md)
  helpArea: 'MenuBar',


  data() {
    return {
      items: ITEMS,
      show:  false,
    }
  },


  methods: {
    open() {
      if (this.show) return
      this.show = true
      // Armed a tick later, or it hears the press that opened it
      setTimeout(() => {
        if (this.show)
          this.undismiss = dismissOn(t => this.$el.contains(t),
            () => this.close())
      })
    },


    close() {
      if (!this.show) return
      this.show = false
      this.undismiss?.()
      this.undismiss = null
    },


    toggle(e) {
      if (this.show) this.close(e)
      else this.open(e)
    },


    dead(item) {return !!item.dead?.(this.$root)},


  },


  unmounted() {this.close()},
}
</script>


<template lang="pug">
.main-menu(v-help="'part.menu'", @click.stop="this.toggle()")
  span #[.fa.fa-bars]

  .dropdown-menu(v-if="show")
    template(v-for="(item, i) in items", :key="i")
      .menu-divider(v-if="item.sep")

      //- The section is named after the ACTION, so a menu entry and a button
      //- that send the same one are explained by the same text
      .menu-option(v-else, v-help="`tool.${item.action}`",
        :inert="dead(item)", @click="$emit('action', item.action)")
        .fa(:class="`fa-${item.icon}`")
        label {{item.label}}
        .hotkey(v-if="item.hotkey") {{item.hotkey}}
</template>


<style lang="stylus">
.main-menu
  position relative
  padding 8px 16px
  cursor pointer
  border-radius 4px

  &:hover
    background #666

  .dropdown-menu
    position absolute
    top 100%
    left 0
    background #2e2e2e
    border 1px solid #3a3a3a
    border-radius 4px
    min-width 180px
    box-shadow 0 4px 12px rgba(0, 0, 0, 0.5)
    z-index 1000
    cursor default

    .menu-option
      display flex
      gap 0.5em
      padding 8px 16px
      cursor pointer
      transition background 0.2s
      align-items center

      &:hover
        background #666

      &[inert]
        opacity 0.5

      label
        flex 1
        cursor inherit
        white-space nowrap

      .hotkey
        font-size 80%
        color #888

    .menu-divider
      height 1px
      background #3a3a3a
      margin 4px 0
</style>
