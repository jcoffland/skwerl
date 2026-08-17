<script>
import Dialog from './Dialog.vue'
import Toggle from './Toggle.vue'
import Select from './Select.vue'
import Input  from './Input.vue'
import {MIN_HEADROOM} from '../engine/outputStage.js'
import {MAX_BARS, MAX_SECONDS} from '../engine/MusicalTime.js'

const UNITS = {bars: 'Bars', time: 'Time'}


export default {
  name: 'ProjectDialog',
  components: {Dialog, Toggle, Select, Input},


  data() {
    return {min: MIN_HEADROOM, headroom: 0, softClip: true,
      length: 0, unit: 'bars', loop: false, bars: 4, bpm: 120,
      accepted: false}
  },


  computed: {
    units()   {return Object.keys(UNITS)},
    labels()  {return UNITS},
    timed()   {return this.unit == 'time'},
    max()     {return this.timed ? MAX_SECONDS : MAX_BARS},
    // Seconds per bar at the tempo the song starts at
    barSec()  {return this.bars * 60 / (this.bpm || 120)},


    // The length said the other way round, so whichever unit is set the one it
    // is not is still in view.  At the starting tempo: what a BPM Out does to
    // that from inside the graph is not knowable from here (see renderSong.js).
    duration() {
      if (!this.length) return 'no end — plays until stopped'

      if (this.timed)
        return `= ${(this.length / this.barSec).toFixed(1)} bars ` +
          `at ${this.bpm} BPM`

      const sec = this.length * this.barSec
      return `= ${Math.floor(sec / 60)}:${String(Math.round(sec % 60))
        .padStart(2, '0')} at ${this.bpm} BPM`
    },
  },


  methods: {
    // Switching unit keeps the length it means, not the number in the box
    setUnit(unit) {
      if (unit == this.unit) return
      if (this.length)
        this.length = unit == 'time'
          ? this.length * this.barSec
          : Math.max(1, Math.round(this.length / this.barSec))
      this.unit = unit
    },
  },


  methods: {
    // Resolves to the new settings, or undefined if cancelled.  `bars` (beats
    // per bar) and `bpm` are read-only here -- they belong to the title bar,
    // and are what turns a bar count into a duration.
    async open(settings) {
      Object.assign(this, settings)
      this.accepted = false
      await this.$refs.dialog.open()

      if (this.accepted)
        return {headroom: +this.headroom, softClip: this.softClip,
          length: +this.length || 0, unit: this.unit, loop: this.loop}
    },


    close(accept = false) {
      this.accepted = accept
      this.$refs.dialog.close()
    },
  }
}
</script>


<template lang="pug">
Dialog.project-dialog(ref="dialog", icon="sliders", title="Project Settings")
  .setting-group
    label.section-label
      .fa.fa-volume-up
      span Output

    .setting-subgroup
      label Headroom
      .row
        input(type="range", :min="min", max="0", step="0.5",
          v-model.number="headroom")
        .value {{headroom.toFixed(1)}} dB

      p.hint.
        How far the mix sits below full scale.  Voices sum, so a patch that
        peaks safely alone can clip once several are playing.

    .setting-subgroup
      label Soft Clip
      .row
        Toggle(v-model="softClip")
        .value {{softClip ? 'On' : 'Off'}}

      p.hint.
        Rounds off anything that still reaches full scale instead of letting
        it square off.  Quieter material passes through untouched.

  .setting-group
    label.section-label
      .fa.fa-flag-checkered
      span Song

    .setting-subgroup
      label Length
      .row
        Input.len(v-if="timed", v-model="length", format="clock",
          placeholder="0:00.00")
        input.len(v-else, type="number", min="0", :max="max", step="1",
          v-model.number="length")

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
        Toggle(v-model="loop")
        .value {{loop ? 'On' : 'Off'}}

      p.hint.
        Wrap back to the start at the end instead of stopping, for working on a
        song.  A render ignores this — it has to end.

  template(#footer)
    button.cancel-button(@click="close(false)")
      .fa.fa-times
      label Cancel

    button.accept-button(@click="close(true)")
      .fa.fa-check
      label Apply
</template>


<style lang="stylus">
.project-dialog
  .setting-group
    label
      display block
      margin-bottom 8px
      font-size 14px
      color #ccc

      &.section-label
        font-size 16px
        font-weight 600
        color #fff
        .fa
          color #4a9eff

    .setting-subgroup
      margin 0 0 20px 24px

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
      font-size 12px
      color #888
</style>
