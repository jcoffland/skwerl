<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import elBox         from './elBox.js'
import stateSub      from './stateSub.js'
import editHost      from './editHost.js'
import tableAudition from './tableAudition.js'
import pm6Bank       from './pm6Bank.js'
import FaceFrame     from './FaceFrame.vue'
import Pm6Algo       from './Pm6Algo.vue'
import MediaGallery  from '../components/MediaGallery.vue'
import {elValue, elDataPath} from '../components/uiElement.js'
import {ctrlKey} from './pointer.js'


// A PM-6's front panel: the algorithm of the preset playing, drawn, in the
// frame every file-playing face has (see FaceFrame.vue) -- the banks to step
// through and the folder over it, the file's name under it.  A click on the
// algorithm opens the panel, where the preset is laid out whole (see
// panels/PM6.vue).  Every change here is one project edit (see pm6Bank.js),
// and MediaResolve reads the presets.
export default {
  name:       'Pm6Face',
  emits:      ['open'],
  mixins:     [elBox, stateSub, editHost, tableAudition, pm6Bank],
  components: {FaceFrame, Pm6Algo, MediaGallery},


  props: {
    compID: {type: String},
    port:   {type: String},
    comp:   {type: Object},
    config: {type: Object, default: {}},
    ui:     {type: Object, default: {}},
  },


  // `playing`: the newest note's bank, -1 where nothing is wired to `bank`
  data() {return {browsing: false, busy: false, playing: -1}},


  computed: {
    bag()        {return elValue(this.comp, this.ui) ?? {}},
    at()         {return elDataPath(this.comp, this.ui)},
    auditionAt() {return {id: this.compID, port: this.port}},
    hue()        {return this.ui.hue ?? '#9cf'},
    drawn()      {return this.banks[this.playing] ? this.playing : this.onShow},
  },


  unmounted() {this.revert()},


  methods: {
    // Ctrl is the grid's copy drag: leave the press alone so it gets there
    onDown(e) {if (!ctrlKey(e)) e.stopPropagation()},
    onOpen(e) {if (!ctrlKey(e)) this.$emit('open')},
    onMessage(msg) {this.playing = msg.data[0]},


    onPick(files) {this.load(files.map(f => f.uri), files[0].name)},
    onMediaDrop(uri, uris = [uri]) {this.load(uris)},


    onClose() {
      this.browsing = false
      this.revert()
    },


    load(uris, name) {
      this.browsing = false
      this.keepAudition()
      this.loadFiles(uris)
    },
  },
}
</script>


<template lang="pug">
.pm6-face(@pointerdown="onDown")
  FaceFrame(:count="banks.length", :shown="onShow", :playing="playing",
    :name="bankName", :browse="compID ? 'Browse PM presets' : ''",
    :bare="roomy", @bank="setBank", @open="browsing = true")
    .f6f-mid(@click="onOpen", title="Click to open")
      Pm6Algo.f6f-algo(:algorithm="preset.algorithm", :hue="hue", fit)
  .f6f-busy(v-if="busy")
  MediaGallery(v-if="browsing", place="pm6", :src="drawnBank.src",
    @pick="onPick", @audition="onAudition", @close="onClose")
</template>


<style lang="stylus">
.pm6-face
  position relative
  width 100%
  height 100%
  overflow hidden

  .f6f-mid
    display flex
    align-items center
    justify-content center
    padding 0 4px 2px
    cursor pointer

  .f6f-algo
    height 100%
    max-width 100%

  .f6f-busy
    position absolute
    inset 0
    background var(--busy)
</style>
