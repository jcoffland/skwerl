<script>
import Icon             from '../ui/Icon.vue'
import KnobCtrl         from '../ui/KnobCtrl.vue'
import ButtonCtrl       from '../ui/ButtonCtrl.vue'
import Meter            from '../ui/Meter.vue'
import BetterSelect     from '../ui/BetterSelect.vue'
import SignalPlot       from '../ui/SignalPlot.vue'
import SpectrumAnalyzer from '../ui/SpectrumAnalyzer.vue'
import WaveformPlot     from '../ui/WaveformPlot.vue'
import Envelope         from '../ui/Envelope.vue'


export default {
  name: 'UIView',
  components: {
    Icon,
    KnobCtrl, ButtonCtrl,  Meter, BetterSelect,
    SignalPlot, SpectrumAnalyzer, WaveformPlot,
    Envelope
  },


  props: {
    id:        {type: String},
    comp:      {type: Object},
    ui:        {type: Object},
    block:     {type: Object},
    highlight: {type: Boolean},
  },


  data() {
    return {
      uis: {
        sigplot:  'SignalPlot',
        fft:      'SpectrumAnalyzer',
        waveform: 'WaveformPlot',
        knob:     'KnobCtrl',
        button:   'ButtonCtrl',
        select:   'BetterSelect',
        meter:    'Meter',
        icon:     'Icon',
        envelope: 'Envelope',
      }
    }
  },


  computed: {
    port() {return this.ui.state || this.ui.input},


    config() {
      const type = this.ui.state ? this.comp?.state : this.comp?.inputs
      return type?.[this.port]
    },


    style() {
      const style = {}
      const {x, y, w = 1, h = 1} = this.ui
      const block = this.block

      if (x < 0) style.right = `${(-x - 1) * block.w}px`
      else style.left = `${x * block.w}px`

      if (y < 0) style.bottom = `${(-y - 1) * block.h}px`
      else style.top = `${y * block.h}px`

      style.width  = `${(w <= 0 ? this.comp.width  + w : w) * block.w}px`
      style.height = `${(h <= 0 ? this.comp.height + h : h) * block.h}px`

      return style
    }
  }
}
</script>


<template lang="pug">
.ui-view(:style="style")
  component(:is="uis[ui.ui]", :compID="id", :comp="comp", :port="port",
    :config="config", :ui="ui", :title="port", :class="{highlight}")
</template>


<style lang="stylus" scoped>
.ui-view
  display flex
  position absolute
  align-items center
  justify-content center

  .highlight
    filter drop-shadow(0 0 4px #ffd700)
    transform translateZ(0)
</style>