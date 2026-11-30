<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import MainMenu    from './MainMenu.vue'
import RecordTimer from './RecordTimer.vue'
import LevelMeter  from './LevelMeter.vue'
import Input       from './Input.vue'
import ProgressBar from './ProgressBar.vue'
import DropMenu    from './DropMenu.vue'


export default {
  name: 'MenuBar',
  components: {MainMenu, RecordTimer, LevelMeter, Input, ProgressBar,
    DropMenu},


  computed: {
    percent() {return Math.round(this.$root.render.fraction * 100)},

    // What goes with being signed in: who as, the room it has, the way out
    accountItems() {
      return [{label: this.$root.account.user?.user, disabled: true},
        {type: 'separator'},
        {label: 'Storage…', icon: 'fa-database', action: 'open-storage'},
        {label: 'Sign Out', icon: 'fa-sign-out', action: 'sign-out'}]
    },

    // A stop rewinds, so with nothing to stop the button is just that rewind
    stopTitle() {
      return this.$root.active ?
        'Stop and reset the audio engine' : 'Rewind to the start'
    },
  },
}
</script>


<template lang="pug">
//- Every part of the bar says where its help lives, and the bar itself answers
//- for the gaps between them (see src/help/vHelp.js)
.menu-bar(v-help, :class="{active: $root.active}")
  MainMenu(@action="$emit('action', $event)")

  .transport
    button.play(v-help="'tool.play-pause'", @click="$emit('action', 'play-pause')",
        :class="{on: $root.playing}",
        :title="$root.playing ? 'Pause' : 'Play'")
      .fa(:class="$root.playing ? 'fa-pause' : 'fa-play'")

    //- Live again once stopped with the transport scrubbed away from the top:
    //- a stop rewinds, so this is the rewind when there is nothing to stop.
    button.stop(v-help="'tool.stop-audio'", @click="$emit('action', 'stop-audio')",
        :disabled="!$root.active && !$root.pos", :title="stopTitle")
      .fa.fa-stop

  LevelMeter(v-help="'part.level'",
    :value="$root.playing ? $root.stats.usage : 0")

  //- Not gated on the transport: the tempo and the time signature are
    project settings, and a project spends most of its life stopped
  .tempo
    //- Not v-model: the tempo comes back from the engine (a BPM Out component
    //- may own it), so the field displays that and only sends on edit.
    Input.bpm(v-help="'part.bpm'", :modelValue="$root.bpm", format="bpm",
      @change="$root.setBPM($event)")
    Input.time-sig(v-help="'part.timesig'", v-model="$root.timeSig",
      format="timesig")

  RecordTimer(v-help="'part.record'", :sec="$root.recSec",
    :active="$root.recording")

  //- Live only while there is something to write, as the menu's Save is
  button.save(v-help="'tool.save-project'",
    @click="$emit('action', 'save-project')", title="Save Project (Ctrl-S)",
    :disabled="!$root.modified && !$root.share")
    .fa.fa-floppy-o

  button.undo(v-help="'tool.undo'", @click="$emit('action', 'undo')",
    :title="`Undo ${$root.undoState.undoDesc || ''} (Ctrl-Z)`",
    :disabled="!$root.undoState.canUndo")
    .fa.fa-undo

  button.redo(v-help="'tool.redo'", @click="$emit('action', 'redo')",
    :title="`Redo ${$root.undoState.redoDesc || ''} (Ctrl-Y)`",
    :disabled="!$root.undoState.canRedo")
    .fa.fa-repeat

  button.snap(v-help="'tool.snap'", @click="$emit('action', 'snap')",
    title="Zoom to fit (Ctrl-0)")
    ScanSquareIcon(:size="20")

  button.profile(v-help="'tool.toggle-profile'",
    @click="$emit('action', 'toggle-profile')",
    :class="{on: $root.profiling}", title="Profile CPU load")
    .fa.fa-tachometer

  //- The render reports here, in the button's own place: it is not modal, so
  //- the project stays there to work on while it runs (see App.renderSong).
  .render-prog(v-if="$root.render.on")
    .render-lines
      .render-what {{$root.render.label}} · {{percent}}%

      ProgressBar(:fraction="$root.render.fraction")

    button.render-stop(v-if="$root.render.stop != null",
      @click="$emit('action', 'cancel-render')", title="Cancel the render")
      .fa.fa-times

  button.render(v-else, v-help="'tool.render-song'",
    @click="$emit('action', 'render-song')",
    title="Render the song to a clip")
    .fa.fa-forward

  .spacer

  .project(v-help="'part.project'")
    | {{$root.project}}
    span.by(v-if="$root.share") shared by {{$root.share.by}}

  img.logo(v-help="'tool.open-about'", src='/images/skwerl-logo-64x128.png',
    @click="$emit('action', 'open-about')")

  //- Who is signed in, where there is a server to sign in to (see
  //- engine/account.js): their picture, and a menu of what goes with it.
  //- `crossorigin` is what lets a provider's picture through the page's COEP.
  DropMenu.account(v-if="$root.account.user", v-help="'part.account'",
    :items="accountItems", :title="$root.account.user.name",
    @select="$emit('action', $event.action)")
    template(#button)
      img.avatar(v-if="$root.account.user.avatar",
        :src="$root.account.user.avatar", crossorigin="anonymous")
      .fa.fa-user-circle(v-else)

  button.sign-in(v-else-if="$root.account.providers.length",
    v-help="'tool.sign-in'", @click="$emit('action', 'sign-in')",
    title="Sign In")
    .fa.fa-sign-in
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

  .account
    display flex
    align-items center

    .dm-button
      padding 0

    .avatar
      width 28px
      height 28px
      border-radius 50%

    .fa-user-circle
      font-size 26px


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

      .progress-bar
        height 5px
        background #000
        border-radius 3px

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

    .by
      margin-left 0.5em
      opacity 0.6
</style>
