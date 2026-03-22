<script>
export default {
  name: 'Dialog',


  props: {
    icon:  {type: String},
    title: {type: String},
  },


  data() {
    return {resolve: null}
  },


  methods: {
    open() {
      this.$refs.dialog.showModal()
      return new Promise((resolve) => {this.resolve = resolve})
    },


    close(accept = false) {
      this.$refs.dialog.close()

      if (this.resolve) {
        this.resolve()
        this.resolve = null
      }
    }
  }
}
</script>


<template lang="pug">
dialog.dialog(ref="dialog", @cancel.prevent="close(false)")
  .dialog-header
    slot(name="header")
      h2
        .fa(:class="`fa-${icon}`")
        span {{title}}

    .close-button(@click="close(false)")
      .fa.fa-times

  .dialog-content.scrollbar
    slot

  .dialog-footer
    slot(name="footer")
      button.cancel-button(@click="close(false)")
        .fa.fa-times
        label Close
</template>


<style lang="stylus">
.dialog
  background #2e2e2e
  border 1px solid #3a3a3a
  border-radius 8px
  width 90%
  max-width 600px
  max-height 80vh
  flex-direction column
  box-shadow 0 8px 32px rgba(0, 0, 0, 0.5)
  padding 0
  color #e0e0e0
  margin auto

  &[open]
    display flex

  &::backdrop
    backdrop-filter blur(1px)

  .fa
    margin-right 0.5em

  .dialog-header
    display flex
    justify-content space-between
    align-items center
    padding 16px 20px
    border-bottom 1px solid #3a3a3a

    h2
      margin 0
      font-size 20px
      font-weight 600

    .close-button
      font-size 24px
      line-height 1
      cursor pointer
      color #aaa
      transition color 0.2s

      .fa
        margin 0

      &:hover
        color #fff

  .dialog-content
    flex 1
    overflow-y auto
    padding 20px
    overflow-y auto
    overflow-x hidden

  .dialog-footer
    display flex
    justify-content flex-end
    gap 12px
    padding 16px 20px
    border-top 1px solid #3a3a3a

    button
      padding 8px 12px
      border none
      border-radius 4px
      cursor pointer
      font-size 14px
      transition all 0.2s

      &.cancel-button
        background #3a3a3a
        color #e0e0e0

        &:hover
          background #4a4a4a

      &.accept-button
        background #4a9eff
        color #fff

        &:hover
          background #5aafff
</style>
