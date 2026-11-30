<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Dialog from './Dialog.vue'


export default {
  name: 'AboutDialog',
  components: {Dialog},


  methods: {
    async open() {return await this.$refs.dialog.open()},
    close(accept = false) {this.$refs.dialog.close(accept)},
  }
}
</script>


<template lang="pug">
Dialog.about-dialog(ref="dialog", icon="question-circle",
  title="About Skwerl Audio")

  .logo
    img(src='/images/skwerl-logo-64x128.png')

  p.
    Skwerl Audio is an open-source, polyphonic web-based modular synthesizer
    designed for musicians, sound designers, and experimenters. By providing a
    flexible, grid-based workspace, it allows users to build complex, arbitrary
    synthesis engines by simply dragging and connecting audio components.
  p.
    Whether you are performing live or designing intricate textures, Skwerl
    provides a professional-grade toolset directly in your browser.

  h2 Key Features
  ul
    li.
      #[strong Modular:] Build anything from simple subtractive synths to
      complex generative patches using a library of oscillators, filters,
      samplers, delays and much more.
    li.
      #[strong Connectivity:] Integrated MIDI input and output for hardware
      integration, along with real-time audio input for processing external
      signals.
    li.
      #[strong Visualization:] High-resolution spectrum analyzers,
      oscilloscopes, and signal plots provide immediate visual feedback for
      your sound.
    li.
      #[strong Recording:] Built-in recording capabilities with support for
      multiple file formats allow you to export your audio for production.

  h2 The Project
  p.
    Skwerl Audio is an open-source initiative created by
    #[strong Joseph Coffland], a developer with a long history of building
    high-performance, distributed systems and Open-Source tools. The project
    aims to democratize professional audio synthesis by leveraging modern web
    technologies to deliver a seamless, installation-free experience.
  p.
    As a living project, Skwerl continues to evolve with the help of the
    open-source community, maintaining a commitment to transparency and
    accessible code while providing a foundation for audio development.

  template(#footer)
    button.accept-button(@click="close()")
      .fa.fa-check
      label Ok
</template>


<style lang="stylus">
.about-dialog .dialog-content
  display flex
  flex-direction column
  gap 1em

  .logo
    display flex
    justify-content center

  ul
    margin-left 2em

    li
      margin-bottom 1em
</style>
