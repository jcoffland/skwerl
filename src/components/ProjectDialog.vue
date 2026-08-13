<script>
import Dialog from './Dialog.vue'
import Toggle from './Toggle.vue'
import {MIN_HEADROOM} from '../engine/outputStage.js'


export default {
  name: 'ProjectDialog',
  components: {Dialog, Toggle},


  data() {
    return {min: MIN_HEADROOM, headroom: 0, softClip: true, accepted: false}
  },


  methods: {
    // Resolves to the new settings, or undefined if cancelled
    async open(headroom, softClip) {
      this.headroom = headroom
      this.softClip = softClip
      this.accepted = false
      await this.$refs.dialog.open()
      if (this.accepted)
        return {headroom: +this.headroom, softClip: this.softClip}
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

    .hint
      margin 6px 0 0
      font-size 12px
      color #888
</style>
