<script>
import Dialog from './Dialog.vue'

// A modal bar for work worth waiting on.  Nested inside another open dialog is
// fine: showModal() puts each one in the top layer, newest above.

export default {
  name: 'ProgressDialog',
  components: {Dialog},


  data() {
    return {
      label:     '',
      fraction:  0,
      cancelled: false,
      finished:  false,
    }
  },


  computed: {
    percent() {return Math.round(this.fraction * 100)},
  },


  methods: {
    open(label) {
      this.label     = label
      this.fraction  = 0
      this.cancelled = false
      this.finished  = false

      // Escape and the header's X close the dialog without coming through
      // cancel(), and a closed bar means the same thing either way: the work
      // polling this is left running with nothing watching it.
      this.$refs.dialog.open().then(() =>
        {if (!this.finished) this.cancelled = true})
    },


    set(fraction, label = null) {
      this.fraction = fraction
      if (label != null) this.label = label
    },


    // Polled by the work itself, which is the only thing that can stop
    stopped() {return this.cancelled},


    cancel() {
      this.cancelled = true
      this.close()
    },


    // The work itself closing it, which is the one close that is not a cancel
    close() {
      this.finished = !this.cancelled
      this.$refs.dialog.close()
    },
  }
}
</script>


<template lang="pug">
Dialog.progress-dialog(ref="dialog", icon="hourglass-half", title="Working")
  .prog-label {{label}}

  .prog-track
    .prog-bar(:style="{width: percent + '%'}")

  .prog-percent {{percent}}%

  template(#footer)
    button.cancel-button(@click="cancel")
      .fa.fa-times
      label Cancel
</template>


<style lang="stylus">
.progress-dialog
  max-width 360px

  .prog-label
    font-size 13px
    color #ccc
    margin-bottom 10px

  .prog-track
    height 8px
    background #1a1a1a
    border-radius 4px
    overflow hidden

    .prog-bar
      height 100%
      background #00f7ff
      box-shadow 0 0 10px #00f7ff
      transition width 0.1s linear

  .prog-percent
    margin-top 6px
    font-family monospace
    font-size 11px
    color #888
    text-align right
</style>
