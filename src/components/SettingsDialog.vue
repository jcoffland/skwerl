<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Dialog from './Dialog.vue'
import Toggle from './Toggle.vue'


export default {
  name: 'SettingsDialog',
  components: {Dialog, Toggle},


  data() {
    return {
      config:   {audio: {}, midi: {}},
      settings: {audio: {}, midi: {}},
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
    async open(settings, config) {
      this.config   = config
      // A setting added after a session was stored has no value in it, so the
      // default belongs here rather than only in whatever reads it
      this.settings = {minimap: true, ...settings}
      await this.$refs.dialog.open()
      return this.settings
    },


    close(accept = false) {this.$refs.dialog.close(accept)},
  }
}
</script>


<template lang="pug">
Dialog.settings-dialog(ref="dialog", icon="cog", title="Settings")
  .setting-group
    label
      .fa.fa-user-o
      span Author Name

    input(type="text", v-model="settings.author")

  .setting-group
    label.section-label
      .fa.fa-desktop
      span Interface

    .setting-subgroup
      label Minimap
      .row
        Toggle(v-model="settings.minimap")
        .value {{settings.minimap ? 'On' : 'Off'}}

  .setting-group(:inert="!audioEnabled")
    label.section-label
      .fa.fa-volume-up
      span Audio Settings

    .setting-subgroup
      label Input Device

      select(v-model="settings.audio.input")
        option(v-if="!config.audio?.inputs?.length", disabled)
          | No audio inputs found

        option(v-for="dev in (config.audio?.inputs ?? [])",
          :key="dev.id", :value="dev.id") {{dev.label}}

    .setting-subgroup
      label Output Device

      select(v-model="settings.audio.output")
        option(v-if="!config.audio?.outputs?.length", disabled)
          | No audio outputs found

        option(v-for="dev in (config.audio?.outputs ?? [])",
          :key="dev.id", :value="dev.id") {{dev.label}}

  .setting-group(:inert="!midiEnabled")
    label.section-label
      .fa.fa-keyboard-o
      span MIDI Settings

    .setting-subgroup
      label Input

      select(v-model="settings.midi.input")
        option(v-if="!config.midi?.inputs?.length", disabled)
          | No MIDI inputs found

        option(v-for="dev in (config.midi?.inputs ?? [])",
          :key="dev.id", :value="dev.id") {{dev.label}}

    .setting-subgroup
      label Output

      select(v-model="settings.midi.output")
        option(v-if="!config.midi?.outputs?.length", disabled)
          | No MIDI outputs found

        //- The way back off.  Inputs have `Any` for this; an output that has
            been picked would otherwise have no setting that means "do not send"
        option(value="") None

        option(v-for="dev in (config.midi?.outputs ?? [])",
          :key="dev.id", :value="dev.id") {{dev.label}}

  template(#footer)
    button.cancel-button(@click="close(false)")
      .fa.fa-times
      label Cancel

    button.accept-button(@click="close(true)")
      .fa.fa-check
      label Save
</template>


<style lang="stylus">
.settings-dialog
  .dialog-content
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

      .row
        display flex
        align-items center
        gap 12px

        .value
          color #e0e0e0
          font-size 14px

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
</style>
