<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import TimeRuler from './TimeRuler.vue'
import {barBeats, barPulses, viewRange, fmtBar, fmtTime, secondsAt}
  from '../engine/transport.js'


// The song's timeline in the toolbar: where the transport is, where it loops,
// and what bar any of that is.  It holds nothing of its own -- the position and
// the region live on the root, so the same region drives the Lanes editor's
// ruler and this one (see engine/transport.js).
export default {
  name:       'TransportBar',
  components: {TimeRuler},


  data() {return {hover: null}},


  computed: {
    view() {
      const v = {
        timed: this.$root.timedLength,
        bpm:   this.$root.bpm || 120,
        beats:  barBeats(this.$root.timeSig),
        pulses: barPulses(this.$root.timeSig),
        start: 0,
        end:   1,
      }

      return {...v, ...viewRange(v, this.$root.pos, this.$root.songLength)}
    },


    loop() {
      return {on: this.$root.loop, start: this.$root.loopStart,
        end: this.$root.loopEnd}
    },


    // What the readout shows: the cursor while it is over the ruler, else the
    // play head
    at() {return this.hover ?? this.$root.pos},
    bar()  {return fmtBar(this.view, this.at)},
    time() {return fmtTime(secondsAt(this.view, this.at))},
  },


  methods: {
    // Live while dragging: no undo entry and no autosave until it is let go
    onLoop(r) {this.$root.setLoop(r.start, r.end, this.$root.loop, false)},
    onCommit() {this.$root.setLoop(this.$root.loopStart, this.$root.loopEnd)},

    toggleLoop() {
      this.$root.setLoop(this.$root.loopStart, this.$root.loopEnd,
        !this.$root.loop)
    },
  },
}
</script>


<template lang="pug">
.transport-bar(v-help)
  button.loop(v-help="'tool.loop'", @click="toggleLoop", :class="{on: $root.loop}",
    title="Loop the marked region, or the whole song when none is marked")
    .fa.fa-repeat

  TimeRuler(v-help="'part.ruler'", :view="view", :pos="$root.pos",
    :loop="loop", :hover="hover",
    @seek="$root.seek($event)", @play="$root.playFrom($event)",
    @loop="onLoop", @hover="hover = $event",
    @commit="onCommit")

  .readout(v-help="'part.readout'",
    :title="hover == null ? 'Play head' : 'Cursor'")
    .bar {{bar}}
    .time {{time}}
</template>


<style lang="stylus">
.transport-bar
  display flex
  align-items stretch
  gap 6px
  height 34px
  background #262626
  border-bottom 1px solid #3a3a3a
  padding 0 8px
  user-select none

  .time-ruler
    flex 1
    min-width 0

  button.loop
    display flex
    align-items center
    background transparent
    border 0
    border-radius 3px
    color #eee
    font-size 16px
    padding 0 7px
    cursor pointer
    outline none

    &:hover
      background #444

    &.on
      color #ffcc33

  .readout
    display flex
    flex-direction column
    justify-content center
    width 7.5em
    font-size 10px
    line-height 1.35
    color #ccc
    text-align right
    font-family monospace

    .time
      color #888
</style>
