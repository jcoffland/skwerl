<script>
export default {
  name: 'SettingsDialog',


  props: {
    settings: {type: Object, required: true}
  },


  data() {
    return {
      localSettings: {...this.settings}
    }
  },


  watch: {
    settings: {
      handler(newSettings) {this.localSettings = {...newSettings}},
      deep: true
    }
  },


  methods: {
    saveSettings() {
      this.$emit('update-settings', this.localSettings)
      this.$emit('close')
    }
  }
}
</script>


<template lang="pug">
.settings-overlay(@click.self="$emit('close')")
  .settings-dialog
    .settings-header
      h2 Settings
      .close-button(@click="$emit('close')") ×

    .settings-content
      .setting-group
        label Grid Size
        input(type="number", v-model.number="localSettings.gridSize",
          min="40", max="200", step="20")

      .setting-group
        label Snap to Grid
        input(type="checkbox", v-model="localSettings.snapToGrid")

      .setting-group
        label Theme
        select(v-model="localSettings.theme")
          option(value="dark") Dark
          option(value="light") Light

      .setting-group
        label.section-label Audio Settings
        // TODO: Add audio-specific settings

      .setting-group
        label.section-label Component Settings
        // TODO: Add component-specific settings

    .settings-footer
      button.cancel-button(@click="$emit('close')") Cancel
      button.save-button(@click="saveSettings") Save
</template>


<style lang="stylus">
.settings-overlay
  position fixed
  top 0
  left 0
  width 100%
  height 100%
  background rgba(0, 0, 0, 0.7)
  display flex
  align-items center
  justify-content center
  z-index 2000

  .settings-dialog
    background #2e2e2e
    border 1px solid #3a3a3a
    border-radius 8px
    width 90%
    max-width 600px
    max-height 80vh
    display flex
    flex-direction column
    box-shadow 0 8px 32px rgba(0, 0, 0, 0.5)

    .settings-header
      display flex
      justify-content space-between
      align-items center
      padding 16px 20px
      border-bottom 1px solid #3a3a3a

      h2
        margin 0
        font-size 18px
        font-weight 600

      .close-button
        font-size 32px
        line-height 1
        cursor pointer
        color #aaa
        transition color 0.2s

        &:hover
          color #fff

    .settings-content
      flex 1
      overflow-y auto
      padding 20px

      .setting-group
        margin-bottom 20px

        label
          display block
          margin-bottom 8px
          font-size 14px
          color #ccc

          &.section-label
            font-size 16px
            font-weight 600
            margin-top 20px
            margin-bottom 12px

        input[type="number"],
        input[type="text"],
        select
          width 100%
          padding 8px 12px
          background #1a1a1a
          border 1px solid #3a3a3a
          border-radius 4px
          color #e0e0e0
          font-size 14px

          &:focus
            outline none
            border-color #4a9eff

        input[type="checkbox"]
          width 20px
          height 20px
          cursor pointer

    .settings-footer
      display flex
      justify-content flex-end
      gap 12px
      padding 16px 20px
      border-top 1px solid #3a3a3a

      button
        padding 8px 24px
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

        &.save-button
          background #4a9eff
          color #fff

          &:hover
            background #5aafff
</style>
