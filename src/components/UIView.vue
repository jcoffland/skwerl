<script>
import Icon             from '../ui/Icon.vue'
import Label            from '../ui/Label.vue'
import KnobCtrl         from '../ui/KnobCtrl.vue'
import ButtonCtrl       from '../ui/ButtonCtrl.vue'
import NumberCtrl       from '../ui/NumberCtrl.vue'
import Meter            from '../ui/Meter.vue'
import BarMeter         from '../ui/BarMeter.vue'
import SelectCtrl       from '../ui/SelectCtrl.vue'
import SignalPlot       from '../ui/SignalPlot.vue'
import SpectrumAnalyzer from '../ui/SpectrumAnalyzer.vue'
import WaveformPlot     from '../ui/WaveformPlot.vue'
import CompressorView   from '../ui/CompressorView.vue'
import Goniometer       from '../ui/Goniometer.vue'
import Envelope         from '../ui/Envelope.vue'
import Ratio            from '../ui/Ratio.vue'
import ValueDisplay     from '../ui/ValueDisplay.vue'
import Missing          from '../ui/Missing.vue'


export default {
  name: 'UIView',
  components: {
    Icon, Label,
    KnobCtrl, ButtonCtrl, NumberCtrl, Meter, BarMeter, SelectCtrl,
    SignalPlot, SpectrumAnalyzer, WaveformPlot, CompressorView, ValueDisplay,
    Goniometer, Envelope, Ratio, Missing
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
        sigplot:    'SignalPlot',
        fft:        'SpectrumAnalyzer',
        waveform:   'WaveformPlot',
        compressor: 'CompressorView',
        goniometer: 'Goniometer',
        knob:       'KnobCtrl',
        number:     'NumberCtrl',
        button:     'ButtonCtrl',
        select:     'SelectCtrl',
        meter:      'Meter',
        barMeter:   'BarMeter',
        icon:       'Icon',
        label:      'Label',
        envelope:   'Envelope',
        ratio:      'Ratio',
        value:      'ValueDisplay',
      }
    }
  },


  computed: {
    uiComp() {return this.uis[this.ui.ui] ?? 'Missing'},
    port()   {return this.ui.state ?? this.ui.input},
    title()  {return this.ui.title ?? this.port},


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
  component(:is="uiComp", :compID="id", :comp="comp", :port="port",
    :config="config", :ui="ui", :title="title", :class="{highlight}")
</template>


<style lang="stylus">
.ui-view
  display flex
  position absolute
  align-items center
  justify-content center

  .highlight
    filter drop-shadow(0 0 4px #ffd700)
    transform translateZ(0)

  > *
    display flex
    flex 1 1 auto
    min-height 0
    min-width 0
    width 100%
    height 100%
    box-sizing border-box
    align-items center
    justify-content center
    // border 1px solid #ff0

    > canvas
      flex 1
      min-height 0
      width 100%
      height 100%
      display block
      background #00
</style>