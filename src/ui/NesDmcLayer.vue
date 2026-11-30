<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import {markRaw}   from 'vue'
import elBox       from './elBox.js'
import mediaHolder from './mediaHolder.js'
import PanelFile   from './PanelFile.vue'
import SampleView  from './kinds/sample/SampleView.vue'
import Input       from '../components/Input.vue'
import Select      from '../components/Select.vue'
import Toggle      from '../components/Toggle.vue'
import {plain}     from './banks.js'
import {ChannelSource} from './kinds/sample/samplePeaks.js'
import registry, {parse} from '../engine/MediaRegistry.js'
import {load as loadAudio} from '../engine/mediaAudio.js'
import {levels, encode, dmcHz, START} from '../algo/dpcm.js'
import {base64ToBytes, bytesToBase64} from '../algo/util.js'

const RATES  = Array.from({length: 16}, (_, r) => r)
const RATE_LABELS = Object.fromEntries(RATES.map(r =>
  [r, `${r}  ${(dmcHz(r) / 1000).toFixed(1)}kHz`]))
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, Math.round(x)))


// A DMC layer of an NES Instrument preset, in its panel: its one sample, which
// any note plays, drawn as the level it plays (the app's wave display,
// SampleView); the rate it plays at, whether it loops, and the level it starts
// from (blank leaves it).  Open replaces the sample with a `.dmc`, or with
// audio encoded at the rate set; Save writes it as a `.dmc`.
export default {
  name:       'NesDmcLayer',
  components: {PanelFile, SampleView, Input, Select, Toggle},
  mixins:     [elBox, mediaHolder],
  mediaKind:  'dmc',
  mediaType:  'DmcSample',


  props: {
    compID: {type: String},
    port:   {type: String},
    comp:   {type: Object, required: true},
    ui:     {type: Object, default: null},
    at:     {type: Array, required: true},    // the layer's edit path
    layer:  {type: Object, required: true},
  },


  computed: {
    mediaUi()    {return {...this.ui, data: this.at.slice(1)}},
    mediaName()  {return 'DPCM'},
    rates()      {return RATES},
    rateLabels() {return RATE_LABELS},
    lv()         {return levels(base64ToBytes(this.layer.bytes ?? ''))},

    // The level the DAC is at, a sample a bit, as audio about its middle
    wave() {
      const out = Float32Array.from(this.lv, v => (v - 64) / 64)
      return markRaw(new ChannelSource([out], dmcHz(this.layer.rate)))
    },
  },


  methods: {
    // A `.dmc` as it is, or audio down to one channel and into bits at the
    // rate set, starting from the middle as the encoder does
    async mediaData(uri) {
      try {
        if (parse(uri).kind == 'dmc') return {bytes:
          bytesToBase64(new Uint8Array(await registry.bytes(uri)))}

        const buf  = await loadAudio(uri)
        const mono = new Float32Array(buf.length)
        for (let c = 0; c < buf.numberOfChannels; c++) {
          const ch = buf.getChannelData(c)
          for (let i = 0; i < mono.length; i++)
            mono[i] += ch[i] / buf.numberOfChannels
        }

        return {bytes: bytesToBase64(encode(mono, buf.sampleRate,
          this.layer.rate)), delta: START}

      } catch (e) {
        this.$root.message(`Could not read that sample: ${e.message}`)
        return null
      }
    },


    set(key, value, desc) {
      const at = [...this.at, key]
      if (value != this.layer[key])
        this.hostEdit([['set', at, value]],
          [['set', at, plain(this.layer[key])]], desc)
    },


    toLevel(v) {return clamp(v, 0, 127)},
  },
}
</script>


<template lang="pug">
.nes-dmc
  .nd-bar.panel-bar
    PanelFile(openTitle="Open a DPCM sample, or audio to encode",
      saveTitle="Save this sample to the library as a .dmc",
      @open="browsing = 'open'", @save="saveToLibrary")
    span.pb-rule
    label Rate
    Select.nd-rate(:modelValue="layer.rate", :choices="rates",
      :labels="rateLabels",
      title="The rate it plays at, and audio opened is encoded for",
      @change="set('rate', $event, 'DMC rate')")
    label Loop
    Toggle(:modelValue="layer.loop",
      @update:modelValue="set('loop', $event, 'DMC loop')")
    label Start
    Input.nd-lvl(:modelValue="0 <= layer.delta ? layer.delta : undefined",
      format="uint", optional, :limit="toLevel",
      title="The level it starts from: blank, where it is",
      @change="set('delta', $event ?? -1, 'DMC start')")
    span.nd-len {{lv.length / 8}} bytes

  SampleView.nd-wave(:source="wave")

  MediaGallery(v-if="browsing", :mode="browsing", place="dmc",
    :name="mediaName", @pick="onPickMedia", @save="onSaveMedia",
    @audition="onAuditionMedia", @close="onCloseBrowser")
</template>


<style lang="stylus">
.nes-dmc
  display flex
  flex-direction column
  min-height 0
  font-size 11px
  color var(--bar-label)

  .nd-bar
    align-items center
    gap 6px
    padding 3px 8px

  .nd-rate
    width 110px
    height 22px

  .nd-lvl
    width 44px

  .nd-len
    margin-left 8px

  .nd-wave
    flex none
    height 72px
</style>
