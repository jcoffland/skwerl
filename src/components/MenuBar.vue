<script>
import Recorder   from './Recorder.vue'
import Toggle     from './Toggle.vue'
import LevelMeter from './LevelMeter.vue'
import Input      from './Input.vue'


export default {
  name: 'MenuBar',
  components: {Recorder, Toggle, LevelMeter, Input},


  props: {
    global: {type: Object, required: true},
  },


  data() {
    return {
      show: {}
    }
  },


  mounted() {document.addEventListener('click', this.onClick)},
  beforeUnmount() {document.removeEventListener('click', this.onClick)},


  methods: {
    toggle(menu) {this.show[menu] = !this.show[menu]},


    onClick(e) {
      for (const menu of Object.keys(this.show))
        if (!this.$refs[`${menu}Menu`].contains(e.target))
          this.show[menu] = false
    }
  }
}
</script>


<template lang="pug">
.menu-bar(:class="{active: global.active}")
  img.logo(src='/images/skwerl-logo-64x128.png')

  .menu-item(@click="toggle('file')", ref="fileMenu")
    span #[.fa.fa-file-o] File

    .dropdown-menu(v-if="show.file")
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

      .menu-divider

      .menu-option(@click="$emit('action', 'open-settings')")
        .fa.fa-cog
        label Settings

      .menu-divider

      .menu-option(@click="$emit('action', 'clear-history')",
        :inert="!global.undoState.canRedo && !global.undoState.canUndo")
        .fa.fa-eraser
        label Wipe history

  .audio-toggle(:title="`${global.active ? 'Stop' : 'Start'} Audio Engine`",
      @click="$emit('action', 'toggle-audio')")
    Toggle(:modelValue="global.active")

    .audio-status(:class="{active: global.active}")
      | Audio: {{global.active ? 'ON' : 'OFF'}}

  LevelMeter(:value="global.active ? $root.stats.usage : 0")

  .tempo(:inert="!global.active")
    Input.bpm(v-model="global.bpm", format="bpm")
    Input.time-sig(v-model="global.timeSig", format="timesig")

  Recorder(:audioCtx="$root.engine?.ctx", :audioNode="$root.engine?.node",
    :filename="global.filename", :active="global.active",
    @msg="$emit('msg', $event)")

  button.undo(@click="$emit('action', 'undo')",
    :title="`Undo ${global.undoState.undoDesc || ''} (Ctrl-Z)`",
    :disabled="!global.undoState.canUndo")
    .fa.fa-undo

  button.redo(@click="$emit('action', 'redo')",
    :title="`Redo ${global.undoState.redoDesc || ''} (Ctrl-Y)`",
    :disabled="!global.undoState.canRedo")
    .fa.fa-repeat

  button.snap(@click="$emit('action', 'snap')", title="Zoom to fit (Ctrl-0)")
    .fa.fa-plus-square-o

  .spacer

  .filename {{global.modified ? '● ' : ''}}{{global.filename}}
</template>


<style lang="stylus">
.menu-bar
  display flex
  gap 5px
  align-items center
  background #333
  padding 0 10px
  border-bottom 1px solid #3a3a3a
  user-select none

  > *
    transition background 0.2s
    height 40px

  &:not(.active)
    .tempo, .recorder, .level-meter
      opacity 0.4

  .menu-item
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
      margin-top 4px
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

        .hotkey
          font-size 80%
          color #888

      .menu-divider
        height 1px
        background #3a3a3a
        margin 4px 0

  .audio-toggle
    display flex
    gap 5px
    cursor pointer
    align-items center
    padding 0 5px
    border-radius 4px

    &:hover
      background #666

    .audio-status
      width 5.5em

      &.active
        color #5ccacb

  .tempo
    display flex
    flex-direction column
    height 40px
    border-radius 4px
    overflow hidden

    .input
      height 50%
      width 6.5em
      text-align center

      &:first-child
        border-bottom 1px solid #3a3a3a

  button
    display flex
    background transparent
    border-radius 3px
    font-size 20px
    border 0
    padding 6px
    align-items center
    color #222
    outline none

    &:not(:disabled)
      color #eee
      cursor pointer

      &:hover
        background #666

  .level-meter
    width 26px
    height 40px
    border-radius 4px
    padding 2px

  .spacer
    flex 1

  .logo
    height 48px

  .filename
    display flex
    text-align right
    align-items center
</style>
