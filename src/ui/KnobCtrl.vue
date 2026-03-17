<script>
import Input   from '../components/Input.vue'
import MsgType from '../engine/MsgType.js'


let knobID = 0


export default {
  name: 'AudioKnob',
  components: {Input},


  props: {
    compID:  {type: String},
    port:    {type: String},
    config:  {type: Object,  default: {}},
    ui:      {type: Object,  default: {}},
  },


  data() {
    return {
      kid:         knobID++,
      value:       0,
      modValue:    undefined,
      actualValue: undefined,
      mod:         false,
      dragging:    false,
      startY:      0,
      startP:      0,
      sensitivity: 200,
      arcAngle:    270,
      lastClick:   0,
      edit:        false,
      editValue:   '',
    }
  },


  watch: {
    'config.value'(value) {
      this.value = value

      if (this.midiMapping)
        this.$nextTick(() => this.midiMapping.set(this.percent))
    },


    'config.mod'(mod) {this.modValue = mod},


    modEnabled(enabled) {
      if (enabled)
        this.$root.engine.subscribe(this.config._index, this.onValueMsg)
      else this.$root.engine.unsubscribe(this.config._index, this.onValueMsg)
      this.actualValue = undefined
    }
  },


  computed: {
    size()       {return this.ui.large ? 80 : 44},
    min()        {return this.config.min  || 0},
    max()        {return this.config.max  || 1},
    step()       {return this.config.step || 0.000001},
    percent()    {return this.getScaledValue(this.value)},
    formatter()  {return this.$fmts[this.ui.format || 'float']},
    display()    {return this.formatter.format(this.value)},


    markerRotation() {
      return 45 + (this.arcAngle * this.getScaledValue(this.ui.marker))
    },


    rotation()       {return 45 + (this.arcAngle * this.percent)},
    setRingStyle()   {return this.getRingStyle(this.percent, 92)},


    valueRingStyle() {
      const diff = this.getScaledValue(this.actualValue) - this.percent
      return this.getRingStyle(diff, 92, this.percent)
    },


    modRotation()  {
      return 45 + (this.arcAngle * (this.modValue + this.percent))
    },


    modRingStyle() {return this.getRingStyle(this.modValue, 84, this.percent)},
    modEnabled()   {return !!this.modValue},


    markerStyle() {
      const color = this.value < this.ui.marker ? '#2e2e2e' : '#cf0f76'
      return {fill: color}
    },
  },


  mounted() {
    this.value    = this.clamp(this.config.value || 0)
    this.modValue = this.config.mod
    if (this.config.midi) this.mapMIDI(this.config.midi)
  },


  beforeUnmount() {
    this.stopDrag()
    this.endEdit()
  },


  methods: {
    sendMsg(index, value) {
      this.$root.engine.sendMsg(MsgType.VALUE, index, value)
    },


    setValue(key, start, end) {
      if (start == end) return
      const data = {id: this.compID, port: this.port, key, start, end}
      this.$root.command('set-value', data)
    },


    onValueMsg(msg)      {this.actualValue = msg.data},
    sendValue(value)     {this.sendMsg(this.config._index,    value)},
    sendMod(value)       {this.sendMsg(this.config._modIndex, value)},
    valueChange(...args) {this.setValue('value', ...args)},
    modChange(...args)   {this.setValue('mod',   ...args)},


    round(value) {
      if (this.config.step == undefined) return value
      return Math.round(value / this.step) * this.step
    },


    clamp(value) {
      return this.round(Math.max(this.min, Math.min(this.max, value ?? 0)))
    },


    getScaledValue(value) {
      value = Math.max(this.min, Math.min(this.max, value))

      if (this.config.scale == 'log') {
        const sMin = this.min + 1
        const sMax = this.max + 1

        return (Math.log2(value + 1) - Math.log2(sMin))
          / Math.log2(sMax / sMin)
      }

      return (value - this.min) / (this.max - this.min)
    },


    getUnscaledValue(percent) {
      let value

      if (this.config.scale == 'log') {
        const sMin = this.min + 1
        const sMax = this.max + 1
        const octaves = Math.log2(sMax / sMin)

        value = (sMin * Math.pow(2, percent * octaves)) - 1

      } else value = percent * (this.max - this.min) + this.min

      return this.clamp(value)
    },


    getRingStyle(percent, radius, offset = 0) {
      const circ = 2 * Math.PI * radius // c = 2πr
      const len  = Math.abs(percent) * circ * this.arcAngle / 360
      const rot  = 135 + (offset + Math.min(percent, 0)) * this.arcAngle

      return {
        transform:       `rotate(${rot}deg)`,
        strokeDasharray: `${len} ${circ}`
      }
    },


    onDblClick(e) {
      if (e.shiftKey) {
        if (!this.modValue) return
        this.modChange(this.modValue, undefined)
        this.modValue = undefined

      } else {
        const start = this.value
        const end   = this.config.default || 0
        if (start != end) this.valueChange(start, end)
      }
    },


    onMouseDown(e) {
      if (e.buttons != 1 || e.button != 0 || this.edit) return
      if (e.ctrlKey || e.metaKey) this.startEdit()
      else if (e.altKey) this.mapMIDI()
      else this.startDrag(e)
    },


    onClick(e) {
      if (!this.$el.contains(e.target)) this.endEdit()
    },


    onMIDIChangeTimeout() {
      this.valueChange(this.midiStartValue, this.value)
      this.midiTimer = undefined
    },


    onMIDIChange(value) {
      if (this.midiTimer == undefined) this.midiStartValue = this.value

      this.value = this.getUnscaledValue(value)
      this.sendValue(this.value)

      clearTimeout(this.midiTimer)
      this.midiTimer = setTimeout(() => this.onMIDIChangeTimeout(), 1000)
    },


    unmapMIDI() {
      if (!this.midiMapping) return
      this.setValue('midi', this.midiMapping.state, undefined)
      this.midiMapping.unmap()
      this.midiMapping = undefined
    },


    mapMIDI(id) {
      const mapping = this.$root.engine.mapMIDI(id, this.onMIDIChange)
      if (mapping) {
        mapping.set(this.percent)

        if (this.midiMapping) this.midiMapping.unmap()
        this.setValue('midi', this.midiMapping?.state, mapping.state)
        this.midiMapping = mapping
      }
    },


    startDrag(e) {
      if (this.edit) return

      // Detect dblclick
      const now  = new Date().getTime()
      const last = this.lastClick
      this.lastClick = now
      if (now - last < 400) return this.onDblClick(e)

      this.dragging = true
      this.mod      = e.shiftKey
      this.startY   = e.touches ? e.touches[0].clientY : e.clientY

      if (this.mod) {
        this.modValue = this.modValue || 0
        this.startP   = this.modValue
        this.startV   = this.modValue

      } else {
        this.startP = this.percent
        this.startV = this.value
      }

      document.addEventListener('mousemove', this.onDrag)
      document.addEventListener('mouseup',   this.stopDrag)
      document.addEventListener('touchmove', this.onDrag, {passive: false})
      document.addEventListener('touchend',  this.stopDrag)
    },


    onDrag(e) {
      if (!this.dragging) return

      const y     = e.touches ? e.touches[0].clientY : e.clientY
      let percent = this.startP + (this.startY - y) / this.sensitivity

      if (this.mod) {
        const newVal = Math.max(-1, Math.min(1, percent))

        if (newVal != this.modValue) {
          this.sendMod(this.modValue = newVal)
          this.config.mod = newVal
        }

      } else {
        percent = Math.max(0, Math.min(1, percent))
        const newVal = this.getUnscaledValue(percent)

        if (newVal != this.value) {
          this.sendValue(this.value = newVal)
          this.config.value = newVal
        }
      }
    },


    stopDrag() {
      if (!this.dragging) return
      this.dragging = false

      if (this.mod) {
        this.mod = false
        if (this.startV != this.modValue)
          this.modChange(this.startV, this.modValue)

      } else if (this.startV != this.value)
        this.valueChange(this.startV, this.value)

      document.removeEventListener('mousemove', this.onDrag)
      document.removeEventListener('mouseup',   this.stopDrag)
      document.removeEventListener('touchmove', this.onDrag)
      document.removeEventListener('touchend',  this.stopDrag)
    },


    startEdit() {
      if (this.edit) return
      this.editValue = this.display
      this.edit      = true
      this.$nextTick(() => this.$refs.edit.focus())
      document.addEventListener('click', this.onClick)
    },


    endEdit(e) {
      if (!this.edit) return
      this.edit = false
      document.removeEventListener('click', this.onClick)
    },


    editChange(value) {
      this.endEdit()
      value = this.clamp(this.formatter.parse(value))
      this.valueChange(this.value, value)
    }
  }
}
</script>


<template lang="pug">
.knob-container(ref="knob", @mousedown.prevent.stop="onMouseDown",
  @touchstart.passive="startDrag", @selectstart.passive)

  .knob-edit(v-if="edit", @click="endEdit")
    Input.knob-edit(ref="edit", v-model="editValue", @change="editChange",
      @keyup.esc="endEdit", @click.stop, @mousedown.stop)

  svg.knob-svg(:style="{width: `${size}px`, height: `${size}px`}",
      viewBox="-100 -100 200 200")
    defs
      radialGradient#radgrad(cx="0", cy="0", r="84",
        gradientUnits="userSpaceOnUse")
        stop(offset="90%", stop-color="#fff")
        stop(offset="100%", stop-color="#eee")

      linearGradient#shadow(x1="0", y1="-84", x2="0", y2="84",
          gradientUnits="userSpaceOnUse")
        stop(offset="0%" stop-color="#000" stop-opacity="0")
        stop(offset="100%" stop-color="#000" stop-opacity="0.25")

      mask(:id="`mask-${kid}-${rotation}`")
        rect(x="-100", y="-100", width="200", height="200", fill="#fff")

        g(:transform="`rotate(${rotation} 0 0)`")
          line(x1="0", y1="65", x2="0", y2="100", stroke="#000",
            stroke-width="12")

        text.knob-value(:style="{'font-size': `${ui.large ? 26 : 28}pt`}",
          fill="#222") {{display}}

    g(:mask="`url(#mask-${kid}-${rotation}`")
      circle.knob-body(r="84", fill="url(#radgrad)")
      circle.knob-shadow(r="84", fill="url(#shadow)")

      polygon.knob-marker(v-if="isFinite(ui.marker)",
        :transform="`rotate(${markerRotation} 0 0)`",
        points="0,84 -15,60, 15,60", :style="markerStyle")

    circle.set-ring(r="92", :style="setRingStyle")
    circle.value-ring(r="92", :style="valueRingStyle",
      v-if="actualValue != undefined")

    g.modulation(v-if="this.modValue ?? 0")
      g.mod-indicator(:transform="`rotate(${modRotation} 0 0)`")
        line(x1="0", y1="65", x2="0", y2="87")
      circle.mod-ring(r="84", :style="modRingStyle")

  .knob-label {{ui.label || port}}
</template>


<style lang="stylus" scoped>
.knob-container
  display flex
  flex-direction column
  align-items center
  cursor pointer
  user-select none
  position relative

  .knob-edit
    position absolute
    z-index 1001
    cursor auto
    display grid
    place-items center
    width 100%
    height 100%

    .input
      user-select text
      pointer-events auto
      width 6em
      height 2em

  .set-ring, .value-ring, .mod-ring
    fill none
    stroke #cf0f76
    stroke-width 10

  .value-ring
    stroke rgba(#fff, 0.6)
    stroke-width 14

  .modulation
    filter drop-shadow(0 0 1px #222)

    .mod-ring, .mod-indicator
      stroke #0066ff
      stroke-width 6

  .knob-value
    font-weight 600
    text-anchor middle
    dominant-baseline middle
    pointer-events none

  .knob-label
    font-size 9pt
    text-align center
    white-space nowrap
    margin-top -4px
    text-transform capitalize
</style>