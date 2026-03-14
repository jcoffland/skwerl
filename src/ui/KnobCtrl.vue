<script>
import Input   from '../components/Input.vue'
import MsgType from '../engine/MsgType.js'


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
    'config.value'(value) {this.value = value},


    modEnabled(enabled) {
      if (enabled)
        this.$root.engine.subscribe(this.config._index, this.onValueMsg)
      else this.$root.engine.unsubscribe(this.config._index, this.onValueMsg)
      delete this.actualValue
    }
  },


  computed: {
    size()       {return this.ui.large ? 80 : 44},
    min()        {return this.config.min  || 0},
    max()        {return this.config.max  || 1},
    step()       {return this.config.step || 0.000001},
    percent()    {return this.getScaledValue(this.value)},
    format()     {return this.ui.format || 'string'},
    display()    {return this.$format[this.format](this.value)},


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
    modEnabled() {return !!this.modValue},


    markerStyle() {
      const color = this.value < this.ui.marker ? '#2a2a2a' : '#cf0f76'
      return {fill: color}
    },
  },


  mounted() {
    this.value    = this.clamp(this.config.value || 0)
    this.modValue = this.config.mod
  },


  beforeUnmount() {
    this.stopDrag()
    this.endEdit()
  },


  methods: {
    sendMsg(index, value) {
      this.$root.engine.sendMsg(MsgType.VALUE, index, value)
    },


    onValueMsg(msg)   {this.actualValue = msg.data},
    sendValue(value)  {this.sendMsg(this.config._index,    value)},
    sendMod(value)    {this.sendMsg(this.config._modIndex, value)},


    getScaledValue(value) {
      value = Math.max(this.min, Math.min(this.max, value))
      const p = (value - this.min) / (this.max - this.min)
      if (this.config.scale == 'log') return Math.log10(99 * p + 1) / 2
      return p
    },


    round(value) {
      if (this.config.step == undefined) return value
      return Math.round(value / this.step) * this.step
    },


    clamp(value) {
      return this.round(Math.max(this.min, Math.min(this.max, value ?? 0)))
    },


    getUnscaledValue(percent) {
      if (this.config.scale == 'log')
        percent = (Math.pow(100, percent) - 1) / 99

      return this.round(percent * (this.max - this.min) + this.min)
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
        this.sendMod(0)
        this.modChange({start: this.modValue})
        this.modValue   = 0
        this.config.mod = 0

      } else {
        const start = this.value
        const end   = this.config.default || 0

        if (start != end) {
          this.sendValue(this.value = end)
          this.valueChange({start, end})
          this.config.value = end
        }
      }
    },


    onMouseDown(e) {
      if (e.buttons != 1) return
      if (e.ctrlKey || e.metaKey) this.startEdit()
      else this.startDrag(e)
    },


    startDrag(e) {
      // Map to MIDI
      if (e.ctrlKey || e.metaKey) {
        if (this.midiListener)
          this.$root.engine.removeMIDIListener(this.midiCtrl, this.midiListener)

        const ctrl = this.$root.engine.lastMIDICtrl

        if (ctrl != undefined) {
          this.midiCtrl = ctrl

          this.midiListener = (ctrl, value) => {
            const sValue = this.getUnscaledValue(value)
            this.sendValue(this.value = sValue)
          }

          this.$root.engine.addMIDIListener(ctrl, this.midiListener)
        }

        return
      }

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

      window.addEventListener('mousemove', this.onDrag)
      window.addEventListener('mouseup',   this.stopDrag)
      window.addEventListener('touchmove', this.onDrag, {passive: false})
      window.addEventListener('touchend',  this.stopDrag)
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
          this.modChange({start: this.startV, end: this.modValue})

      } else if (this.startV != this.value)
        this.valueChange({start: this.startV, end: this.value})

      window.removeEventListener('mousemove', this.onDrag)
      window.removeEventListener('mouseup',   this.stopDrag)
      window.removeEventListener('touchmove', this.onDrag)
      window.removeEventListener('touchend',  this.stopDrag)
    },


    valueChange(change) {
      if (change.start == change.end) return
      const data = {id: this.compID, port: this.port, ...change}
      this.$root.command('set-value', data)
    },


    modChange(change) {
      if (change.start == change.end) return
      const data = {id: this.compID, port: this.port, key: 'mod', ...change}
      this.$root.command('set-value', data)
    },


    startEdit() {
      this.editValue = this.display
      this.edit      = true
      this.$nextTick(() => this.$refs.edit.focus())
      window.addEventListener('click', this.endEdit)
    },


    endEdit(e) {
      if (e && this.$el.contains(e.target)) return
      this.edit = false
      window.removeEventListener('click', this.endEdit)
    },


    editChange(value) {
      this.endEdit()
      value = this.clamp(this.$parse[this.format](value))
      this.valueChange({start: this.value, end: value})
    }
  }
}
</script>


<template lang="pug">
.knob-container(ref="knob", @mousedown.prevent.stop="onMouseDown",
  @touchstart.passive="startDrag", @selectstart.passive)

  Input.knob-edit(ref="edit", v-if="edit", v-model="editValue",
    @change="editChange")

  svg.knob-svg(:style="{width: `${size}px`, height: `${size}px`}",
    viewBox="-100 -100 200 200")
    circle.knob-shadow(r="86")
    circle.knob-body(r="84")

    polygon.knob-marker(v-if="isFinite(ui.marker)",
      :transform="`rotate(${markerRotation} 0 0)`",
      points="0,84 -15,60, 15,60", :style="markerStyle")

    circle.set-ring(r="92", :style="setRingStyle")
    circle.value-ring(r="92", :style="valueRingStyle",
      v-if="actualValue != undefined")

    g.modulation(v-if="this.modValue ?? 0")
      //- circle.mod-circle(r="84")
      g.mod-indicator(:transform="`rotate(${modRotation} 0 0)`")
        line(x1="0", y1="60", x2="0", y2="87")
      circle.mod-ring(r="84", :style="modRingStyle")

    g.knob-indicator(:transform="`rotate(${rotation} 0 0)`")
      line(x1="0", y1="65", x2="0", y2="100")

    text.knob-value(:style="{'font-size': `${ui.large ? 26 : 28}pt`}")
      | {{display}}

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
    width 6em
    height 2em
    left 50%
    top 50%
    transform translate(-50%, -50%)
    z-index 1000

  .knob-shadow
    fill #000
    filter blur(6px)

  .knob-body
    fill #ccc

  .set-ring, .value-ring, .mod-ring
    fill none
    stroke #cf0f76
    stroke-width 10

  .value-ring
    stroke rgba(#fff, 0.6)
    stroke-width 14

  .knob-indicator, .mod-indicator
    stroke #2a2a2a
    stroke-width 12

  .modulation
    .mod-circle
      fill rgba(#00aaff, 0.4)

    .mod-ring
      stroke #0066ff
      stroke-width 6

    .mod-indicator
      stroke #0066ff
      stroke-width 6

  .knob-value
    fill #333
    font-weight 600
    text-anchor middle
    dominant-baseline middle
    pointer-events none

  .knob-label
    font-size 11pt
    text-align center
    white-space nowrap
    margin-top -6px
</style>