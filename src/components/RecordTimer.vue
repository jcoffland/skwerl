<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
// How long the automatic recording has been running.  Read only: recording
// follows the audio engine, so there is nothing here to press.

const clock = sec => {
  const h = Math.floor(sec / 3600)
  const m = Math.floor(sec / 60) % 60
  const s = Math.floor(sec) % 60
  const p = n => String(n).padStart(2, '0')

  return h ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`
}


export default {
  name: 'RecordTimer',
  props: ['sec', 'active'],
  computed: {time() {return clock(this.sec || 0)}},
}
</script>


<template lang="pug">
.record-timer(:class="{active}", title="Automatic recording time")
  .time {{time}}
</template>


<style lang="stylus">
.record-timer
  display flex
  font-family 'Courier New', monospace
  background #111
  border-radius 4px
  height 40px

  .time
    display flex
    flex 1
    align-items center
    justify-content center
    width 4.5em
    background #000
    border-radius 4px
    color #eee
    font-size 12pt
    font-weight bold

  &.active .time
    color #00f7ff
</style>
