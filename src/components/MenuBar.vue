<script>
import MainMenu    from './MainMenu.vue'
import RecordTimer from './RecordTimer.vue'
import LevelMeter  from './LevelMeter.vue'
import Input       from './Input.vue'


export default {
  name: 'MenuBar',
  components: {MainMenu, RecordTimer, LevelMeter, Input},


  computed: {
    percent() {return Math.round(this.$root.render.fraction * 100)},
  },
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

  //- Not gated on the transport: the tempo and the time signature are
    project settings, and a project spends most of its life stopped
  .tempo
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

  button.profile(@click="$emit('action', 'toggle-profile')",
    :class="{on: $root.profiling}", title="Profile CPU load")
    .fa.fa-tachometer

  //- The render reports here, in the button's own place: it is not modal, so
  //- the project stays there to work on while it runs (see App.renderSong).
  .render-prog(v-if="$root.render.on")
    .render-lines
      .render-what {{$root.render.label}} · {{percent}}%

      .render-track
        .render-bar(:style="{width: percent + '%'}")

    button.render-stop(@click="$emit('action', 'cancel-render')",
      title="Cancel the render")
      .fa.fa-times

  button.render(v-else, @click="$emit('action', 'render-song')",
    title="Render the song to a clip")
    .fa.fa-forward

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

  // Dimmed while the transport is stopped because they have nothing to show
  // then.  Not the tempo: that is a project setting, and it is as editable
  // stopped as running.
  &:not(.active)
    .record-timer, .level-meter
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

  .render-prog
    display flex
    align-items center
    gap 4px
    padding-left 6px
    background #111
    border-radius 4px

    .render-lines
      display flex
      flex-direction column
      justify-content center
      gap 3px
      width 9.5em

      .render-what
        font-size 10px
        color #ccc
        white-space nowrap
        overflow hidden
        text-overflow ellipsis

      .render-track
        height 5px
        background #000
        border-radius 3px
        overflow hidden

        .render-bar
          height 100%
          background #00f7ff
          box-shadow 0 0 8px #00f7ff
          transition width 0.1s linear

    button.render-stop
      font-size 16px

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
