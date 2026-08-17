<script>
export default {
  name: 'MainMenu',


  data() {
    return {
      show: false
    }
  },


  methods: {
    open() {
      if (this.show) return
      this.show = true
      document.addEventListener('click', this.onClick)
    },


    close() {
      if (!this.show) return
      this.show = false
      document.removeEventListener('click', this.onClick)
    },


    toggle(e) {
      if (this.show) this.close(e)
      else this.open(e)
    },


    onClick(e) {
      if (!this.$el.contains(e.target)) this.show = false
    }
  }
}
</script>


<template lang="pug">
.main-menu(@click.stop="this.toggle()")
  span #[.fa.fa-bars]

  .dropdown-menu(v-if="show")
    .menu-option(@click="$emit('action', 'new-project')")
      .fa.fa-file
      label New
      .hotkey Ctrl-N

    .menu-option(@click="$emit('action', 'open-project')")
      .fa.fa-folder-open
      label Open
      .hotkey Ctrl-O

    .menu-option(@click="$emit('action', 'save-project')")
      .fa.fa-save
      label Save
      .hotkey Ctrl-S

    .menu-option(@click="$emit('action', 'save-project-lib')")
      .fa.fa-book
      label Save to Library…

    .menu-divider

    .menu-option(@click="$emit('action', 'export-space')")
      .fa.fa-download
      label Export Workspace…

    .menu-option(@click="$emit('action', 'import-space')")
      .fa.fa-upload
      label Import Workspace…

    .menu-divider

    .menu-option(@click="$emit('action', 'render-song')",
      :inert="$root.rendering")
      .fa.fa-forward
      label Render Song…

    .menu-option(@click="$emit('action', 'open-recordings')")
      .fa.fa-microphone
      label Recordings

    .menu-option(@click="$emit('action', 'open-project-settings')")
      .fa.fa-sliders
      label Project Settings

    .menu-option(@click="$emit('action', 'open-settings')")
      .fa.fa-cog
      label Settings

    .menu-option(@click="$emit('action', 'open-about')")
      .fa.fa-question-circle
      label About Skwerl

    .menu-divider

    .menu-option(@click="$emit('action', 'clear-history')",
      :inert="!$root.undoState.canRedo && !$root.undoState.canUndo")
      .fa.fa-eraser
      label Wipe history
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
