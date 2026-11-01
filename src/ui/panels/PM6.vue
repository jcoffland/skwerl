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
// A bank holds a REFERENCE to a file.  So the panel shows the preset and
// changes none of it, and the pencil opens a SESSION on the bank on show's
// file: heard live on this component, with an undo of its own, saved to the
// file.  Opening a file, and every change to the banks, is a project edit (see
// pm6Bank.js).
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
      if (files?.length) this.loadFiles(files.map(f => f.uri), files[0].name)
    },
  },
}
</script>


<template lang="pug">
.pm6-panel
  Pm6Editor(v-if="editing", :bank="bank", :audition="auditionAt",
    @saved="pointAt($event, 'save preset')", @done="editing = false",
    @msg="$root.message($event)")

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
