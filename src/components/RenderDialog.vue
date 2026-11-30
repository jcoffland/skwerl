<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Dialog    from './Dialog.vue'
import {formats} from '../engine/encode.js'
import {barBeats, barPulses, fmtBar, fmtTime, secondsAt}
  from '../engine/transport.js'

const FMT_KEY = 'renderFormat'


// What to render and what to write it as.  The song's end and the marked region
// both live on the root, in whatever unit the transport counts -- beats for a
// length in bars, seconds for one in time -- which is what a render is given
// too, so nothing converts here (see engine/transport.js).
export default {
  name:       'RenderDialog',
  components: {Dialog},


  data() {
    return {
      fmts:     [],
      fmt:      localStorage.getItem(FMT_KEY) || 'wav',
      name:     '',
      named:    '',          // ...what it is called if the field is cleared
      region:   false,
      accepted: false,
    }
  },


  computed: {
    view() {
      return {timed: this.$root.timedLength, bpm: this.$root.bpm || 120,
        beats:  barBeats(this.$root.timeSig),
        pulses: barPulses(this.$root.timeSig)}
    },


    // A region is only on offer once one is marked on the ruler
    marked() {return this.$root.loopStart < this.$root.loopEnd},


    range() {
      return this.region
        ? {start: this.$root.loopStart, end: this.$root.loopEnd}
        : {start: 0, end: this.$root.songLength}
    },


    span() {return this.range.end - this.range.start},


    // Where it starts, where it ends and how long that runs.  The time is what
    // the tempo running now makes of it: a length in bars is only a time once
    // the graph has played it (see renderSong.estimateFrames).
    summary() {
      const {start, end} = this.range

      return `Bar ${fmtBar(this.view, start)} – ${fmtBar(this.view, end)} · ` +
        fmtTime(secondsAt(this.view, this.span))
    },
  },


  methods: {
    // Resolves with {fmt, name, start, end}, or null if it was dismissed.  What
    // this browser will encode depends on the rate it is asked about, so that
    // comes from the engine that is going to render it.
    async open(rate, name) {
      this.accepted = false
      this.name     = this.named = name
      this.region   = this.marked
      this.fmts     = await formats(rate, 2)
      if (!this.fmts.some(f => f.id == this.fmt)) this.fmt = this.fmts[0].id

      await this.$refs.dialog.open()
      if (!this.accepted || this.span <= 0) return null

      return {fmt: this.fmt, name: this.name.trim() || this.named,
        ...this.range}
    },


    setFormat(fmt) {
      this.fmt = fmt
      localStorage.setItem(FMT_KEY, fmt)
    },


    close(accept = false) {
      this.accepted = accept
      this.$refs.dialog.close()
    },
  },
}
</script>


<template lang="pug">
Dialog.render-dialog(ref="dialog", icon="forward", title="Render Song")
  .setting-group
    label Name
    input(v-model="name", spellcheck="false", :placeholder="named",
      @keyup.enter="span <= 0 || close(true)")

  .setting-group
    label Range
    select(:value="region ? 'region' : 'song'",
        @change="region = $event.target.value == 'region'")
      option(value="song") Whole song
      option(value="region", :disabled="!marked") Marked region

  .setting-group
    label Format
    select(:value="fmt", @change="setFormat($event.target.value)")
      option(v-for="f in fmts", :key="f.id", :value="f.id") {{f.label}}

  .render-note {{summary}}

  template(#footer)
    button.cancel-button(@click="close(false)")
      .fa.fa-times
      label Cancel

    button.accept-button(:inert="span <= 0", @click="close(true)")
      .fa.fa-forward
      label Render
</template>


<style lang="stylus">
.render-dialog
  max-width 420px

  .setting-group
    display flex
    align-items center
    gap 10px
    margin-bottom 14px

    label
      width 70px
      color #aaa

    select, input
      flex 1
      background #1a1a1a
      color #e0e0e0
      border 1px solid #3a3a3a
      border-radius 3px
      padding 4px 6px

  .render-note
    color #888
    font-size 9pt
    font-family monospace
</style>
