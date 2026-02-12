<script>
export default {
  name: 'MenuBar',


  props: {
    active:   {type: Boolean, default: false},
    filename: {type: String,  default: ''},
  },


  data() {
    return {
      showFileMenu: false
    }
  },


  mounted() {
    document.addEventListener('click', this.onClick)
  },


  beforeUnmount() {
    document.removeEventListener('click', this.onClick)
  },


  methods: {
    toggleFileMenu() {this.showFileMenu = !this.showFileMenu},


    onMenu(action) {
      this.showFileMenu = false
      this.$emit(action)
    },


    onClick(event) {
      if (this.showFileMenu &&
        !this.$refs.fileMenuButton.contains(event.target))
        this.showFileMenu = false
    }
  }
}
</script>


<template lang="pug">
.menu-bar
  .menu-item(@click="toggleFileMenu" ref="fileMenuButton")
    span File
    .dropdown-menu(v-if="showFileMenu" @click.stop)
      .menu-option(@click="onMenu('new-project')")
        | New Project
      .menu-option(@click="onMenu('open-project')")
        | Open Project
      .menu-option(@click="onMenu('save-project')")
        | Save Project
      .menu-divider
      .menu-option(@click="onMenu('open-settings')")
        | Settings

  .audio-toggle(:class="{active: active}",
    @click="$emit('toggle-audio')",
    :title="active ? 'Stop Audio Engine' : 'Start Audio Engine'")
    .toggle-icon
      .toggle-slider(:class="{active: active}")

    span {{active ? 'Audio: ON' : 'Audio: OFF'}}

  .filename ({{filename}})
</template>


<style lang="stylus">
.menu-bar
  height 40px
  background #2a2a2a
  display flex
  align-items center
  padding 0 10px
  border-bottom 1px solid #3a3a3a
  user-select none

  .menu-item
    position relative
    padding 8px 16px
    cursor pointer
    border-radius 4px
    transition background 0.2s

    &:hover
      background #3a3a3a

    .dropdown-menu
      position absolute
      top 100%
      left 0
      margin-top 4px
      background #2a2a2a
      border 1px solid #3a3a3a
      border-radius 4px
      min-width 180px
      box-shadow 0 4px 12px rgba(0, 0, 0, 0.5)
      z-index 1000

      .menu-option
        padding 8px 16px
        cursor pointer
        transition background 0.2s

        &:hover
          background #3a3a3a

      .menu-divider
        height 1px
        background #3a3a3a
        margin 4px 0

  .audio-toggle
    margin-left 20px
    display flex
    align-items center
    gap 8px
    padding 6px 12px
    border-radius 4px
    cursor pointer
    transition background 0.2s

    &:hover
      background #3a3a3a

    &.active
      background #1a4d1a

      &:hover
        background #225522

    .toggle-icon
      width 36px
      height 20px
      background #444
      border-radius 10px
      position relative
      transition background 0.3s

      .toggle-slider
        position absolute
        width 16px
        height 16px
        background #999
        border-radius 50%
        top 2px
        left 2px
        transition all 0.3s

        &.active
          left 18px
          background #4ade80

    &.active .toggle-icon
      background #2a5a2a

  .filename
    text-align right
    flex 1
</style>
