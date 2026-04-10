<script>
import Port             from '../ui/Port.vue'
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
    Port, Icon, Label,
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
        port:       'Port',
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
    port()   {return this.ui.state ?? this.ui.input ?? this.ui.output},
    title()  {return this.ui.title ?? this.port},


    config() {
      if (this.ui.state)  return this.comp.state[this.port]
      if (this.ui.input)  return this.comp.inputs[this.port]
      if (this.ui.output) return this.comp.outputs[this.port]
    },


    style() {
      const style = {}
      let {r, l, t, b, w = 1, h = 1} = this.ui

      const scaleX = this.ui.units == 'px' ? 1 : this.block.w
      const scaleY = this.ui.units == 'px' ? 1 : this.block.h

      if (r != undefined) style.right  = `${r * scaleX}px`
      if (l != undefined) style.left   = `${l * scaleX}px`
      if (t != undefined) style.top    = `${t * scaleY}px`
      if (b != undefined) style.bottom = `${b * scaleY}px`

      if (l != undefined && r != undefined) w = this.comp.width  - r - l
      if (t != undefined && b != undefined) h = this.comp.height - b - t

      style.width  = `${w * scaleX}px`
      style.height = `${h * scaleY}px`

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