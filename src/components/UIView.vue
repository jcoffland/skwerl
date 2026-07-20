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
import PianoRoll        from '../ui/PianoRoll.vue'
import Curve            from '../ui/Curve.vue'
import FilterView       from '../ui/FilterView.vue'
import Missing          from '../ui/Missing.vue'


export default {
  name:   'UIView',
  inject: ['portMap'],
  components: {
    Port, Icon, Label,
    KnobCtrl, ButtonCtrl, NumberCtrl, Meter, BarMeter, SelectCtrl,
    SignalPlot, SpectrumAnalyzer, WaveformPlot, CompressorView, ValueDisplay,
    Goniometer, Envelope, Ratio, PianoRoll, Curve, FilterView, Missing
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
        group:      'Port',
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
        pianoroll:  'PianoRoll',
        curve:      'Curve',
        filterview: 'FilterView',
      }
    }
  },


  computed: {
    uiComp() {return this.uis[this.ui.ui] ?? 'Missing'},
    isIn()   {return !!this.ui.input},
    isOut()  {return !!this.ui.output},
    port()   {return this.ui.state ?? this.ui.input ?? this.ui.output},
    title()  {return this.ui.title ?? this.port},


    config() {
      if (this.ui.ui == 'group') return {type: 'signal', color: this.ui.color}
      if (this.ui.state)  return this.comp.state[this.port]
      if (this.ui.input)  return this.comp.inputs[this.port]
      if (this.ui.output) return this.comp.outputs[this.port]
    },


    dims() {
      const comp = this.comp
      let {r, l, t, b, w = 1, h = 1, units} = this.ui

      const gridW  = this.block.w
      const gridH  = this.block.h
      const scaleX = units == 'px' ? 1 : gridW
      const scaleY = units == 'px' ? 1 : gridH
      const compW  = comp.width  * gridW
      const compH  = comp.height * gridH

      l *= scaleX
      r *= scaleX
      w *= scaleX
      t *= scaleY
      b *= scaleY
      h *= scaleY

      w = (isFinite(l) && isFinite(r)) ? compW - r - l : (isFinite(w) ? w : 1)
      h = (isFinite(t) && isFinite(b)) ? compH - t - b : (isFinite(h) ? h : 1)
      const x = isFinite(l) ? l : (isFinite(r) ? compW - r - w : 0)
      const y = isFinite(t) ? t : (isFinite(b) ? compH - b - h : 0)

      return {x, y, w, h}
    },


    style() {
      const {x, y, w, h} = this.dims
      return {
        left:   `${x}px`,
        top:    `${y}px`,
        width:  `${w}px`,
        height: `${h}px`,
      }
    }
  },


  watch: {
    dims: {
      immediate: true,
      handler() {
        if (this.id && (this.isOut || this.isIn))
          this.portMap.setPortDims(this.id, this.port, this.isOut, this.dims)
      },
    }
  },


  beforeUnmount() {
    if (this.id) this.portMap.delPortDims(this.id, this.port, this.isOut)
  },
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