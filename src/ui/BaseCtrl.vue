<script>
import Input   from '../components/Input.vue'
import MsgType from '../engine/MsgType.js'


const BaseCtrl = {
  name: 'BaseCtrl',
  components: {Input},


  props: {
    compID: {type: String},
    port:   {type: String},
    config: {type: Object,  default: {}},
    ui:     {type: Object,  default: {}},
  },


  watch: {
    // A spec-less config (a library entry preview, whose stored internals only
    // carry overridden values) has no value to show: fall back rather than let
    // undefined reach the formatter and the knob's rotation.
    'config.value'(value) {
      this.value = value ?? this.config.default ?? this.min

      if (this.midiMapping)
        this.$nextTick(() => this.midiMapping.set(this.percent))
    },


    'config.midi'(id) {
      if (id) this.mapMIDI(id)
      else this.unmapMIDI()
    },
  },


  computed: {
    min()       {return this.config.min  || 0},
    max()       {return this.config.max  || 1},
    step()      {return this.config.step || 0.000001},
    percent()   {return this.getScaledValue(this.value)},
    formatter() {return this.$fmts[this.ui.format || 'float']},
    display()   {return this.formatter.format(this.value)},
  },


  data() {
    return {
      klass:       '',
      value:       0,
      actualValue: undefined,
      dragging:    false,
      startY:      0,
      startP:      0,
      sensitivity: 200,
      lastClick:   0,
      edit:        false,
      editValue:   '',
      learning:    false,               // armed for MIDI-learn
    }
  },


  beforeMount() {
    if (this.$options.name == 'BaseCtrl') return // Don't insert child slot

    const render = this.$.render
    this.$._baseCache = []

    this.$.render = (proxy, cache, ...args) => {
      this.$.slots.default = () => [render.call(proxy, proxy, cache, ...args)]
      // NOTE: render functions must have different cache arguments
      return BaseCtrl.render.call(proxy, proxy, this.$._baseCache, ...args)
    }
  },


  mounted() {
    this.value = this.clamp(this.config.value || 0)
    if (this.config.midi) this.mapMIDI(this.config.midi)
  },


  beforeUnmount() {
    this.onPointerUp()
    this.endEdit()
    if (this.learning) this.$root.engine.cancelLearnMIDI()
    // Detach from the MIDI handler so a removed component's mapping stops
    // firing at a stale index.  config.midi is left intact so undo/reload
    // restore the mapping when the control remounts.
    this.midiMapping?.unmap()
  },


  methods: {
    $super(method, ...args) {
      return BaseCtrl.methods[method].call(this, ...args)
    },


    addEvents(target, events) {
      Object.entries(events).forEach(([name, handler]) => {
        target.addEventListener(name, handler)
      })
    },


    removeEvents(target, events) {
      Object.entries(events).forEach(([name, handler]) => {
        target.removeEventListener(name, handler)
      })
    },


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

      // True geometric scale: the geometric mean of [min,max] sits at 0.5
      // (e.g. 0.01..100 puts 1 straight up).  min must be > 0.
      if (this.config.scale == 'ratio') {
        const lMin = Math.log(this.min)
        return (Math.log(value) - lMin) / (Math.log(this.max) - lMin)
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

      } else if (this.config.scale == 'ratio') {
        const lMin = Math.log(this.min)
        value = Math.exp(lMin + percent * (Math.log(this.max) - lMin))

      } else value = percent * (this.max - this.min) + this.min

      return this.clamp(value)
    },


    sendMsg(index, value) {
      this.$root.engine.sendMsg(MsgType.VALUE, index, value)
    },


    setValue(key, start, end) {
      if (start == end) return
      const data = {id: this.compID, port: this.port, key, start, end}
      this.$root.command('set-value', data)
    },


    onValueMsg(msg)      {this.actualValue = msg.data},
    sendValue(value)     {this.sendMsg(this.config._index, value)},
    valueChange(...args) {this.setValue('value', ...args)},


    onDblClick(e) {
      if (e.altKey) this.unmapMIDI()
      else if (!e.ctrlKey && !e.metaKey) {
        const start = this.value
        const end   = this.config.default || 0
        if (start != end) this.valueChange(start, end)
      }
    },


    onClick(e) {
      if (!this.$el.contains(e.target)) {
        e.preventDefault()
        e.stopPropagation()
        this.endEdit()
      }
    },


    onPointerDown(e) {
      e.preventDefault()
      e.stopPropagation()

      this.$el.setPointerCapture(e.pointerId)
      if (e.buttons != 1 || e.button != 0 || this.edit) return

      // Detect dblclick
      const now  = new Date().getTime()
      const last = this.lastClick
      this.lastClick = now
      if (now - last < 400) return this.onDblClick(e)

      if (e.ctrlKey || e.metaKey) return this.startEdit()
      if (e.altKey) return this.mapMIDI()

      // Start drag
      this.dragging = true
      this.startY   = e.clientY
      this.startP   = this.percent
      this.startV   = this.value
    },


    onPointerMove(e) {
      if (!this.dragging) return

      const y     = e.clientY
      let percent = this.startP + (this.startY - y) / this.sensitivity

      percent = Math.max(0, Math.min(1, percent))
      const newVal = this.getUnscaledValue(percent)

      if (newVal != this.value) {
        this.sendValue(this.value = newVal)
        this.config.value = newVal
      }
    },


    onPointerUp() {
      if (!this.dragging) return
      this.dragging = false
      this.valueChange(this.startV, this.value)
    },


    onMIDIChangeTimeout() {
      this.valueChange(this.midiStartValue, this.value)
      this.midiTimer = undefined
    },


    onMIDIChange(value) {
      if (this.midiTimer == undefined) this.midiStartValue = this.value

      this.value = this.getUnscaledValue(value)
      this.sendValue(this.value)
      this.config.value = this.value   // mirror drag: live reactive config (vis)

      clearTimeout(this.midiTimer)
      this.midiTimer = setTimeout(() => this.onMIDIChangeTimeout(), 1000)
    },


    unmapMIDI() {
      if (this.learning) {              // cancel a pending learn on this ctrl
        this.learning = false
        this.$root.engine.cancelLearnMIDI()
      }
      if (!this.midiMapping) return
      this.setValue('midi', this.midiMapping.state, undefined)
      this.midiMapping.unmap()
      this.midiMapping = undefined
    },


    mapMIDI(state) {
      if (state && this.midiMapping?.state?.id == state?.id) return

      if (state) {                      // restore a saved mapping immediately
        const mapping = this.$root.engine.mapMIDI(state, this.onMIDIChange)
        if (mapping) this.applyMapping(mapping)
        return
      }

      // Alt-click: arm learn — the next control moved binds to this ctrl
      this.learning = true
      this.$root.engine.learnMIDI(this.onMIDIChange, mapping => {
        this.learning = false
        if (mapping) this.applyMapping(mapping)
      })
    },


    applyMapping(mapping) {
      mapping.set(this.percent)
      if (this.midiMapping) this.midiMapping.unmap()
      if (!mapping.matches(this.config.midi))
        this.setValue('midi', this.midiMapping?.state, mapping.state)
      this.midiMapping = mapping
    },


    startEdit() {
      if (this.edit) return
      this.editValue = this.display
      this.edit      = true

      this.$nextTick(() => this.$refs.edit.focus())
      document.addEventListener('click', this.onClick)
    },


    endEdit() {
      if (!this.edit) return
      this.edit = false
      document.removeEventListener('click', this.onClick)
    },


    onEditChange(value) {
      if (!this.edit) return
      this.endEdit()
      value = this.clamp(this.formatter.parse(value))
      this.valueChange(this.value, value)
    },
  }
}

export default BaseCtrl
</script>


<template lang="pug">
.base-ctrl(:class="[klass, {learning}]", @pointerdown="onPointerDown",
  @pointermove="onPointerMove", @pointerup="onPointerUp",
  @pointercancel="onPointerUp")

  slot {{display}}

  .base-ctrl-edit(v-if="edit")
    Input(ref="edit", v-model="editValue", @change="onEditChange",
      @keyup.esc="endEdit", @click.stop="true", @pointerdown.stop="true")

  .base-ctrl-label {{ui.label || port}}
</template>


<style lang="stylus">
.base-ctrl
  flex 1
  display flex
  position relative

  &.learning
    outline 2px solid #4a9eff
    outline-offset -2px
    border-radius 3px

  .base-ctrl-edit
    position absolute
    z-index 1001
    cursor auto
    display grid
    place-items center
    height 100%

    .input
      width 5em
      height 2em
      border-radius 3px
      box-shadow 0 4px 8px rgba(#000, 0.6)

  .base-ctrl-label
    font-size 9pt
    text-align center
    white-space nowrap
    margin-top -4px
    text-transform capitalize
</style>
