<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import panelHost     from '../panelHost.js'
import editHost      from '../editHost.js'
import tableAudition from '../tableAudition.js'
import pm6Bank       from '../pm6Bank.js'
import PanelCtrl     from '../PanelCtrl.vue'
import PanelFile     from '../PanelFile.vue'
import BankTools     from '../BankTools.vue'
import Pm6Preset     from '../Pm6Preset.vue'
import Pm6Editor     from '../../components/Pm6Editor.vue'
import MediaGallery  from '../../components/MediaGallery.vue'
import BanksDialog   from '../../components/BanksDialog.vue'


// A PM-6 at panel size: the preset its bank on show plays, laid out whole,
// and the banks, as a Wavetable's (docs/PM6.md, panels/Wavetable.vue).
//
// A bank IS a preset, the project's own copy (see pm6Bank.js).  The panel
// shows the one on show, and the pencil edits it: project edits, heard as
// they are made (see components/Pm6Editor.vue).
export default {
  name:       'PM6Panel',
  components: {PanelCtrl, PanelFile, BankTools, Pm6Preset, Pm6Editor, MediaGallery,
    BanksDialog},
  mixins:     [panelHost, editHost, tableAudition, pm6Bank],

  // The bar, the operator strips and the two rows beneath them
  panelMin:   260,
  panelIcon:  'fa-keyboard-o',


  data() {return {browsing: null, editing: false, busy: false}},


  watch: {id() {this.editing = false}},


  unmounted() {this.revert()},


  computed: {
    at()         {return ['data']},
    auditionAt() {return {id: this.id, port: this.port}},
    title()      {return this.comp?.name || this.bankName},
  },


  methods: {
    onClose() {
      this.browsing = null
      this.revert()
    },


    onPick(files) {
      this.browsing = null
      this.keepAudition()
      if (files?.length) this.loadFiles(files.map(f => f.uri))
    },
  },
}
</script>


<template lang="pug">
.pm6-panel
  Pm6Editor(v-if="editing", :id="id", :port="port", :shown="onShow",
    :bank="bank", @done="editing = false", @msg="$root.message($event)")

  template(v-else)
    .f6-bar.panel-bar
      PanelFile(openTitle="Open a PM preset or DX7 .syx", :save="false",
        @open="browsing = 'open'")
      button(v-help="'tool.edit'", title="Edit the preset",
        @click="editing = true")
        i.fa.fa-pencil
      span.pb-rule

      //- The banks, and which is on show: what Open opens into and the pencil
      //- edits, as a Wavetable's
      BankTools(:count="banks.length", :shown="onShow",
        :help="'ui/PM6Panel:part.banks'", @bank="setBank", @add="addBank",
        @del="delBank", @clear="clearBanks", @manage="managing = true")
      span.f6-name {{bankName}}

    .f6-body
      Pm6Preset(:preset="preset")
        PanelCtrl.f6-knob(v-if="!nested", port="bright")

  MediaGallery(v-if="browsing", :mode="browsing", place="pm6", :name="title",
    @pick="onPick", @audition="onAudition", @close="onClose")
  BanksDialog(v-if="managing", :host="this", @close="managing = false")
</template>


<style lang="stylus">
.pm6-panel
  display flex
  flex 1
  flex-direction column
  min-height 0
  min-width 0
  overflow hidden

  .f6-bar
    flex none

  .f6-name
    margin-left 8px
    color #9ab

  .f6-body
    flex 1
    min-height 0
    overflow-x auto
    overflow-y hidden

  .f6-knob
    width 54px
    height 54px
</style>
