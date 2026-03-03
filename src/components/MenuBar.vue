<script>
import Recorder   from './Recorder.vue'
import Toggle     from './Toggle.vue'
import LevelMeter from '../ui/LevelMeter.vue'


export default {
  name: 'MenuBar',
  components: {Recorder, Toggle, LevelMeter},


  props: {
    active:    {type: Boolean, required: true},
    undoState: {type: Object,  required: true},
    modified:  {type: Boolean, required: true},
    filename:  {type: String,  required: true},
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
.menu-bar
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

  .audio-toggle(:title="`${active ? 'Stop' : 'Start'} Audio Engine`",
    @click="$emit('action', 'toggle-audio')")
    Toggle(:modelValue="active")

    .audio-status(:class="{active}") Audio: {{active ? 'ON' : 'OFF'}}

  LevelMeter(:value="$root.stats.usage")

  Recorder(:audioCtx="$root.engine?.ctx", :audioNode="$root.engine?.node",
    :filename="filename", :active="active", @msg="$emit('msg', $event)")

  button.undo(@click="$emit('action', 'undo')",
    :title="`Undo ${undoState.undoDesc || ''}`",
    :disabled="!undoState.canUndo")
    .fa.fa-undo

  button.redo(@click="$emit('action', 'redo')",
    :title="`Redo ${undoState.redoDesc || ''}`",
    :disabled="!undoState.canRedo")
    .fa.fa-repeat

  button.snap(@click="$emit('action', 'snap')", title="Zoom to fit")
    .fa.fa-plus-square-o

  .spacer

  .filename {{modified ? '● ' : ''}}{{filename}}
</template>


<style lang="stylus">
.menu-bar
  display flex
  gap 5px
  align-items center
  background #111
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
        display flex
        gap 0.5em
        padding 8px 16px
        cursor pointer
        transition background 0.2s

        &:hover
          background #3a3a3a

        label
          flex 1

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
    height 100%
    align-items center
    padding 0 5px

    &:hover
      background #222

    .audio-status
      width 5.5em

      &.active
        color #5ccacb

  button
    display flex
    background #444444
    color #666
    border-radius 3px
    font-size 20px
    margin 0 3px
    border 0
    padding 6px

    &:not(:disabled)
      color #eee
      cursor pointer

      &:hover
        background #666

  .level-meter
    width 26px
    height 36px
    padding 2px

  .spacer
    flex 1

  .logo
    height 48px

  .filename
    text-align right
</style>
