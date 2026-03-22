<script>
export default {
  name: 'SettingsDialog',


  data() {
    return {
      config:   {audio: {}, midi: {}},
      settings: {audio: {}, midi: {}},
      resolve:  null
    }
  },


  computed: {
    audioEnabled() {
      return this.config.audio?.inputs?.length ||
        this.config.audio?.outputs?.length
    },


    midiEnabled() {
      return this.config.midi?.inputs?.length ||
        this.config.midi?.outputs?.length
    }
  },


  methods: {
    open(settings, config) {
      console.log(config)
      this.config   = config
      this.settings = {...settings}
      this.$refs.dialog.showModal()
      return new Promise((resolve) => {this.resolve = resolve})
    },


    close(save = false) {
      this.$refs.dialog.close()

      if (this.resolve) {
        this.resolve(save ? {...this.settings} : null)
        this.resolve = null
      }
    }
  }
}
</script>


<template lang="pug">
dialog.settings-dialog(ref="dialog", @cancel.prevent="close(false)")
  .settings-header
    h2
      .fa.fa-cog
      span Settings

    .close-button(@click="close(false)")
      .fa.fa-times

  .settings-content
    .setting-group
      label
        .fa.fa-file-text-o
        span Project Name

      input(type="text", v-model="settings.project")

    .setting-group
      label
        .fa.fa-user-o
        span Author Name

      input(type="text", v-model="settings.author")

    .setting-group(:inert="!audioEnabled")
      label.section-label
        .fa.fa-volume-up
        span Audio Settings

      .setting-subgroup
        label Input Device

        select(v-model="settings.audio.input")
          option(v-if="!config.audio?.inputs?.length", disabled)
            | No audio inputs found

          option(v-for="input in (config.audio?.inputs ?? [])",
            :key="input.deviceId", :value="input.deviceId") {{input.label}}

      .setting-subgroup
        label Output Device

        select(v-model="settings.audio.output")
          option(v-if="!config.audio?.outputs?.length", disabled)
            | No audio outputs found

          option(v-for="output in (config.audio?.outputs ?? [])",
            :key="output.deviceId", :value="output.deviceId") {{output.label}}

    .setting-group(:inert="!midiEnabled")
      label.section-label
        .fa.fa-keyboard-o
        span MIDI Settings

      .setting-subgroup
        label Input

        select(v-model="settings.midi.input")
          option(v-if="!config.midi?.inputs?.length", disabled)
            | No MIDI inputs found

          option(v-for="device in (config.midi?.inputs ?? [])",
            :key="device.deviceId", :value="device.deviceId") {{device.name}}

      .setting-subgroup
        label Output

        select(v-model="settings.midi.output")
          option(v-if="!config.midi?.outputs?.length", disabled)
            | No MIDI outputs found

          option(v-for="device in (config.midi?.outputs ?? [])",
            :key="device.deviceId", :value="device.deviceId") {{device.name}}

  .settings-footer
    button.cancel-button(@click="close(false)")
      .fa.fa-times
      label Cancel

    button.save-button(@click="close(true)")
      .fa.fa-check
      label Save
</template>


<style lang="stylus">
.settings-dialog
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

  .settings-header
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

  .settings-content
    flex 1
    overflow-y auto
    padding 20px

    .setting-group
      margin-bottom 24px

      &[inert]
        opacity 0.3

      .setting-subgroup
        margin-bottom 12px
        margin-left 24px

      label
        display block
        margin-bottom 8px
        font-size 14px
        color #ccc
        i
          width 18px
          text-align center

        &.section-label
          font-size 16px
          font-weight 600
          margin-top 10px
          margin-bottom 12px
          color #fff
          i
            color #4a9eff

      input[type="text"], select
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

  .settings-footer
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

      &.save-button
        background #4a9eff
        color #fff

        &:hover
          background #5aafff
</style>
