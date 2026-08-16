<script>
import MainMenu    from './MainMenu.vue'
import RecordTimer from './RecordTimer.vue'
import LevelMeter  from './LevelMeter.vue'
import Input       from './Input.vue'


export default {
  name: 'MenuBar',
  components: {MainMenu, RecordTimer, LevelMeter, Input},
}
</script>


<template lang="pug">
.menu-bar(:class="{active: $root.active}")
  MainMenu(@action="$emit('action', $event)")

  .transport
    button.play(@click="$emit('action', 'play-pause')",
        :class="{on: $root.playing}",
        :title="$root.playing ? 'Pause' : 'Play'")
      .fa(:class="$root.playing ? 'fa-pause' : 'fa-play'")

    button.stop(@click="$emit('action', 'stop-audio')",
        :disabled="!$root.active",
        title="Stop and reset the audio engine")
      .fa.fa-stop

  LevelMeter(:value="$root.playing ? $root.stats.usage : 0")

  .tempo(:inert="!$root.active")
    //- Not v-model: the tempo comes back from the engine (a BPM Out component
    //- may own it), so the field displays that and only sends on edit.
    Input.bpm(:modelValue="$root.bpm", format="bpm",
      @change="$root.setBPM($event)")
    Input.time-sig(v-model="$root.timeSig", format="timesig")

  RecordTimer(:sec="$root.recSec", :active="$root.recording")

  button.undo(@click="$emit('action', 'undo')",
    :title="`Undo ${$root.undoState.undoDesc || ''} (Ctrl-Z)`",
    :disabled="!$root.undoState.canUndo")
    .fa.fa-undo

  button.redo(@click="$emit('action', 'redo')",
    :title="`Redo ${$root.undoState.redoDesc || ''} (Ctrl-Y)`",
    :disabled="!$root.undoState.canRedo")
    .fa.fa-repeat

  button.snap(@click="$emit('action', 'snap')", title="Zoom to fit (Ctrl-0)")
    .fa.fa-plus-square-o

  button.midimap(@click="$emit('action', 'open-midi-map')",
    title="MIDI mappings")
    .fa.fa-sliders

  button.recordings(@click="$emit('action', 'open-recordings')",
    title="Recordings")
    .fa.fa-microphone

  button.profile(@click="$emit('action', 'toggle-profile')",
    :class="{on: $root.profiling}", title="Profile CPU load")
    .fa.fa-tachometer

  .spacer

  .project {{$root.project}} {{$root.modified ? '● ' : ''}}

  img.logo(src='/images/skwerl-logo-64x128.png',
    @click="$emit('action', 'open-about')")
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
    .tempo, .record-timer, .level-meter
      opacity 0.4

  .transport
    display flex
    gap 4px
    align-items center

    > button
      display flex
      align-items center
      justify-content center
      border-radius 4px
      font-size 26px
      width 44px
      height 36px

    .play.on
      color #00f7ff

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

  .profile.on:not(:disabled)
    color #ffcc33

  .level-meter
    width 26px
    height 40px
    border-radius 4px
    padding 2px

  .spacer
    flex 1

  .logo
    cursor pointer
    height 48px
    margin-left 2em

  .project
    display flex
    text-align right
    align-items center
</style>
