<script>
import Input   from '../components/Input.vue'
import MsgType from '../engine/MsgType.js'
import {elSpec} from '../components/uiElement.js'
import {round, clamp, toPercent, fromPercent} from '../engine/portScale.js'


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
      this.value = value ?? this.spec.default ?? this.min
    },
  },


  computed: {
    // What this control drives it through: the port's spec, narrowed by any
    // override on the face element (see elSpec)
    spec()      {return elSpec(this.config, this.ui)},
    min()       {return this.spec.min  || 0},
    max()       {return this.spec.max  || 1},
    step()      {return this.spec.step || 0.000001},
    percent()   {return this.getScaledValue(this.value)},
    formatter() {return this.$fmts[this.ui.format || 'float']},
    display()   {return this.formatter.format(this.value)},
  },


  data() {
    return {
      klass:        '',
      value:        0,
      actualValue:  undefined,
      actualVoices: undefined,
      dragging:     false,
      startY:       0,
      startP:       0,
      sensitivity:  200,
      lastClick:    0,
      edit:         false,
      editValue:    '',
      learning:     false,              // armed for MIDI-learn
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
  },


  beforeUnmount() {
    this.onPointerUp()
    this.endEdit()
    if (this.learning) this.$root.engine.cancelLearnMIDI()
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


    // Scaling lives in portScale.js, shared with whatever else drives a port
    round(value)              {return round(this.spec, value)},
    clamp(value)              {return clamp(this.spec, value)},
    getScaledValue(value)     {return toPercent(this.spec, value)},
    getUnscaledValue(percent) {return fromPercent(this.spec, percent)},


    sendMsg(index, value) {
      this.$root.engine.sendMsg(MsgType.VALUE, index, value)
    },


    setValue(key, start, end) {
      if (start == end) return
      const data = {id: this.compID, port: this.port, key, start, end}
      this.$root.command('set-value', data)
    },


    // What the DSP used, per voice: `[current voice, ...values]`, NaN where a
    // voice is not sounding (see BufferEngine._pub).  `actualValue` is the
    // current voice's, which is what a single readout wants; a control that
    // draws the whole domain reads `actualVoices` (see KnobCtrl).
    onValueMsg(msg) {
      const d = msg.data
      if (!d?.length) return this.actualVoices = this.actualValue = undefined

      const cur = d[(d[0] | 0) + 1]
      this.actualVoices = d
      this.actualValue  = isFinite(cur) ? cur : undefined
    },
    sendValue(value)     {this.sendMsg(this.config._index, value)},
    valueChange(...args) {this.setValue('value', ...args)},


    onDblClick(e) {
      if (e.altKey) this.unmapMIDI()
      else if (!e.ctrlKey && !e.metaKey) {
        const start = this.value
        const end   = this.spec.default || 0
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


    // A control is only the gesture and the readout: the mapping itself is
    // owned by MidiMap, which follows `config.midi` on the component.  Both of
    // these just write that, and the live mapping follows.
    unmapMIDI() {
      if (this.learning) {              // cancel a pending learn on this ctrl
        this.learning = false
        this.$root.engine.cancelLearnMIDI()
      }
      if (this.config.midi) this.setValue('midi', this.config.midi, undefined)
    },


    // Alt-click: arm learn -- the next control moved binds to this input
    mapMIDI() {
      this.learning = true
      this.$root.engine.learnMIDI(() => {}, mapping => {
        this.learning = false
        if (!mapping) return

        if (!mapping.matches(this.config.midi))
          this.setValue('midi', this.config.midi, mapping.state)

        // The learn bound to a throwaway callback; MidiMap maps it for real
        mapping.unmap()
      })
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
