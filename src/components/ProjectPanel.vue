<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Toggle from './Toggle.vue'
import Select from './Select.vue'
import Input  from './Input.vue'
import {MIN_HEADROOM} from '../engine/outputStage.js'
import {MAX_BARS, MAX_SECONDS} from '../engine/MusicalTime.js'
import {barBeats} from '../engine/transport.js'

const UNITS = {bars: 'Bars', time: 'Time'}


// The project's own settings, as a tab of the bottom panel.  Every edit lands at
// once -- there is no Apply, because a panel is not something you dismiss: the
// song's end and the output stage are exactly the settings you want to hear the
// effect of while you change them.
export default {
  name:       'ProjectPanel',
  components: {Toggle, Select, Input},


  data() {return {min: MIN_HEADROOM}},


  computed: {
    units()  {return Object.keys(UNITS)},
    labels() {return UNITS},

    headroom() {return this.$root.headroom},
    softClip() {return this.$root.softClip},
    length()   {return this.$root.length},
    unit()     {return this.$root.lengthUnit},
    loop()     {return this.$root.loop},
    timed()    {return this.unit == 'time'},
    max()      {return this.timed ? MAX_SECONDS : MAX_BARS},

    // Seconds per bar at the tempo the song starts at
    barSec() {
      return barBeats(this.$root.timeSig) * 60 / (this.$root.bpm || 120)
    },


    // The length said the other way round, so whichever unit is set the one it
    // is not is still in view.  At the starting tempo: what a BPM Out does to
    // that from inside the graph is not knowable from here (see renderSong.js).
    duration() {
      if (!this.length) return 'no end — plays until stopped'

      if (this.timed)
        return `= ${(this.length / this.barSec).toFixed(1)} bars ` +
          `at ${this.$root.bpm} BPM`

      const sec = this.length * this.barSec
      return `= ${Math.floor(sec / 60)}:${String(Math.round(sec % 60))
        .padStart(2, '0')} at ${this.$root.bpm} BPM`
    },
  },


  methods: {
    setOutput(headroom, softClip) {this.$root.setOutput(headroom, softClip)},
    setSong(length, unit, loop)   {this.$root.setSong(length, unit, loop)},


    // Switching unit keeps the length it means, not the number in the box
    setUnit(unit) {
      if (unit == this.unit) return
      const length = !this.length ? 0 : unit == 'time'
        ? this.length * this.barSec
        : Math.max(1, Math.round(this.length / this.barSec))

      this.setSong(length, unit, this.loop)
    },
  },
}
</script>


<template lang="pug">
.project-panel(v-help)
  .pp-scroll
    .setting-group
      label.section-label
        span Output

      .setting-subgroup
        label Headroom
        .row
          input(type="range", :min="min", max="0", step="0.5", :value="headroom",
            @input="setOutput(+$event.target.value, softClip)")
          .value {{headroom.toFixed(1)}} dB

        p.hint.
          How far the mix sits below full scale.  Voices sum, so a patch that
          peaks safely alone can clip once several are playing.

      .setting-subgroup
        label Soft Clip
        .row
          Toggle(:modelValue="softClip",
            @update:modelValue="setOutput(headroom, $event)")
          .value {{softClip ? 'On' : 'Off'}}

        p.hint.
          Rounds off anything that still reaches full scale instead of letting
          it square off.  Quieter material passes through untouched.

    .setting-group
      label.section-label
        span Song

      .setting-subgroup
        label Length
        .row
          Input.len(v-if="timed", :modelValue="length", format="clock",
            placeholder="0:00.00", @change="setSong($event, unit, loop)")
          input.len(v-else, type="number", min="0", :max="max", step="1",
            :value="length", @change="setSong($event.target.value, unit, loop)")

          Select.unit(:modelValue="unit", :choices="units", :labels="labels",
            @update:modelValue="setUnit($event)")

          .value.wide {{duration}}

        p.hint.
          Where the song ends.  The transport stops there and rewinds, so play
          starts from the top again — and it is what an offline render renders.
          Zero leaves it open ended.

        p.hint.
          In #[b bars] the end holds wherever the tempo goes, which is what a
          song usually wants.  In #[b time] it lands on the clock instead, so a
          tempo the graph drives will move which bar it falls on.

      .setting-subgroup(:inert="!length")
        label Loop
        .row
          Toggle(:modelValue="loop",
            @update:modelValue="setSong(length, unit, $event)")
          .value {{loop ? 'On' : 'Off'}}

        p.hint.
          Wrap back to the start at the end instead of stopping, for working on a
          song.  A render ignores this — it has to end.
</template>


<style lang="stylus">
.project-panel
  flex 1
  display flex
  min-height 0
  min-width 0

  .pp-scroll
    flex 1
    min-width 0
    overflow auto
    padding 10px 16px
    display flex
    flex-wrap wrap
    align-items flex-start
    gap 24px

  .setting-group
    min-width 380px
    flex 1

    label
      display block
      margin-bottom 8px
      font-size 13px
      color #ccc

      &.section-label
        font-size 14px
        font-weight 600
        color #fff
        .fa
          color #4a9eff

    .setting-subgroup
      margin 0 0 16px 20px

      &[inert]
        opacity 0.4

    .row
      display flex
      align-items center
      gap 12px

      input[type="range"]
        flex 1

      .value
        width 5em
        text-align right
        font-variant-numeric tabular-nums
        color #e0e0e0

        &.wide
          width auto
          text-align left

      .len, input.len
        width 7em
        flex 0 0 auto
        text-align right

      .unit
        width 6em
        flex 0 0 auto

    .hint
      margin 6px 0 0
      font-size 11px
      color #888
</style>
