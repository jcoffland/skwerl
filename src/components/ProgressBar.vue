<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
// A track and the bar along it.  With no fraction there is nothing to measure
// against -- a decode that does not report, a length not yet known -- and the
// bar sweeps instead.  Height and track colour are the host's.
export default {
  name: 'ProgressBar',
  props: {fraction: {type: Number, default: null}},
}
</script>


<template lang="pug">
.progress-bar(:class="{sweep: fraction == null}")
  .prog-fill(:style="fraction == null ? {} : {width: fraction * 100 + '%'}")
</template>


<style lang="stylus">
.progress-bar
  height 8px
  background #1a1a1a
  border-radius 4px
  overflow hidden

  .prog-fill
    height 100%
    background #00f7ff
    box-shadow 0 0 10px #00f7ff
    transition width 0.1s linear

  &.sweep .prog-fill
    width 30%
    animation prog-sweep 1.2s ease-in-out infinite alternate

@keyframes prog-sweep
  from
    margin-left 0
  to
    margin-left 70%
</style>
