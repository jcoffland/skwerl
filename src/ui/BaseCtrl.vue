<script>
import CtrlDialog from './CtrlDialog.vue'
import PopupMenu  from '../components/PopupMenu.vue'
import MsgType    from '../engine/MsgType.js'
import {isPrimary, ctrlKey} from './pointer.js'
import {elSpec}  from '../components/uiElement.js'
import {marksOf} from './voiceValues.js'
import {round, clamp, toPercent, fromPercent, restPercent}
  from '../engine/portScale.js'


const BaseCtrl = {
  name: 'BaseCtrl',
  components: {CtrlDialog, PopupMenu},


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


    'config.mod'(mod)      {this.modValue = mod},
    'config.modMode'(mode) {this.modeValue = mode},


    // Only a modulated port is worth watching: raw, what the DSP used is the
    // value the control already shows.
    modEnabled(enabled) {
      if (enabled)
        this.$root.engine.subscribe(this.config._index, this.onValueMsg)
      else this.$root.engine.unsubscribe(this.config._index, this.onValueMsg)

      this.actualVoices = undefined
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
    restPct()   {return restPercent(this.spec)},
    formatter() {return this.$fmts[this.spec.format || 'float']},
    display()   {return this.formatter.format(this.value)},
    modEnabled(){return this.modMode != 'raw'},


    // What a connected signal does here, and what that draws as: it moves the
    // control `modDepth` of its travel from `modBase`.  The two have to answer
    // exactly what BufferEngine._span does, or the ring promises one sweep and
    // the DSP performs another.
    modMode() {
      return this.modeValue ??
        (this.modValue == undefined ? 'raw' : 'offset')
    },

    modBase()  {return this.modMode == 'scale' ? this.restPct : this.percent},
    modDepth() {
      if (this.modMode == 'scale')  return this.percent - this.restPct
      return this.modMode == 'offset' ? (this.modValue ?? 0) : 0
    },


    // What can be done to this control, as its own menu.  Right-click, like
    // every other structural object in the app -- which is also what freed
    // Ctrl and Alt here for the meanings they carry everywhere else.
    //
    // The component's menu is NOT what should open over a knob: nothing on it
    // is about the knob, and it used to open without even selecting the
    // component it acted on.
    ctrlMenu() {
      const menu = [{name: 'edit', label: 'Configure…'},
        {name: 'reset', label: 'Reset to default'}]

      if (this.canMod && this.modValue)
        menu.push({name: 'clearMod', label: 'Clear modulation'})

      menu.push({type: 'separator'},
        {name: 'learn', label: this.learning ? 'Listening…' : 'MIDI learn'})

      if (this.config.midi) menu.push({name: 'unmap', label: 'Clear MIDI'})

      return menu
    },


    // Where each sounding voice actually is, 0..1 along the control's travel:
    // what a modulated control shows beyond the value it was set to.  The
    // current voice comes last and reads brightest, as everywhere else.
    actualMarks() {
      return marksOf(this.actualVoices)
        .map(m => ({...m, at: this.getScaledValue(m.value)}))
    },
  },


  data() {
    return {
      klass:        '',
      value:        0,
      // A control that can be shift-dragged to set a modulation depth, which
      // means one that also draws the range that opens up: the knob's ring, the
      // fader's band.  The inspector's views of the same input show what
      // modulation did with it but do not set it.
      canMod:       true,
      mod:          false,         // a shift-drag is setting the depth
      modValue:     undefined,     // the port's modulation depth, -1..1
      modeValue:    undefined,     // ...and which mode applies it (see modMode)
      actualVoices: undefined,     // what the DSP used, per voice
      dragging:     false,
      startY:       0,
      startP:       0,
      sensitivity:  200,
      lastClick:    0,
      edit:         false,              // the value/mod/MIDI dialog is open
      // Whether this control's menu has been laid down yet.  `Popup` renders
      // with `v-show` and teleports to the body, so mounting one per control
      // would leave a hidden div for every knob in the app -- the palette
      // alone draws ninety components' worth.  Laid down on the first
      // right-click and kept, which costs one per control ever used.
      menuOn:       false,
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
    this.value     = this.clamp(this.config.value || 0)
    this.modValue  = this.config.mod
    this.modeValue = this.config.modMode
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


    // What the DSP used, per voice (see BufferEngine._pub and voiceValues);
    // `actualMarks` turns it into something to draw
    onValueMsg(msg) {
      this.actualVoices = msg.data?.length ? msg.data : undefined
    },
    sendValue(value)     {this.sendMsg(this.config._index, value)},
    valueChange(...args) {this.setValue('value', ...args)},

    // The depth, on its own index, so it lands per sample like the value does
    sendMod(value)       {this.sendMsg(this.config._modIndex, value)},
    modChange(...args)   {this.setValue('mod', ...args)},


    // A double-click on a value RESETS it, as it does everywhere (see
    // docs/Mouse_Input.md).  Shift takes the modulation off the same way.
    //
    // Alt used to unmap MIDI here; that is on the control's own menu now,
    // which is what let Alt go back to meaning "ignore the snap".
    onDblClick(e) {
      if (e.shiftKey && this.canMod) {
        if (!this.modValue) return
        this.modChange(this.modValue, undefined)
        this.modValue = undefined
        return
      }

      const start = this.value
      const end   = this.spec.default || 0
      if (start != end) this.valueChange(start, end)
    },


    onPointerDown(e) {
      // Ctrl belongs to the SURFACE: it is the grid's copy drag, and a
      // component has to be copy-draggable by any part of itself.  This used
      // to claim it for the value dialog -- and stop the press before the grid
      // could see it -- so Ctrl-dragging a component by its button worked and
      // by its knob did not (see docs/Mouse_Input.md).  The dialog is on the
      // control's own menu now.
      if (ctrlKey(e)) return

      // ...and only what this control actually handles is swallowed, so a
      // right press reaches `contextmenu` with the component still selectable
      if (!isPrimary(e)) return

      e.preventDefault()
      e.stopPropagation()

      this.$el.setPointerCapture(e.pointerId)
      if (this.edit) return

      // Detect dblclick
      const now  = new Date().getTime()
      const last = this.lastClick
      this.lastClick = now
      if (now - last < 400) return this.onDblClick(e)

      // Start drag
      this.dragging = true
      this.startY   = e.clientY
      this.startP   = this.percent
      this.startV   = this.value

      // Shift-drags the depth instead of the value: how far modulation may take
      // this port, -1..1 of its travel.  The one place in the app that reads a
      // modifier flag directly, because it is the one documented exception to
      // what Shift means (see docs/Mouse_Input.md, Known exceptions).  The gesture is the same on every
      // control; what differs is how each one draws the range it opens up.
      //
      // Not in scale mode, which has no depth of its own -- there the reach IS
      // where the control is set, so a plain drag is already the gesture for it.
      if (e.shiftKey && this.canMod && this.modMode != 'scale') {
        this.mod      = true
        this.modValue = this.modValue || 0
        this.startP   = this.modValue
        this.startV   = this.modValue
        return
      }

      const at = this.percentAt(e)
      if (at != null) this.setPercent(at)
    },


    // Where the pointer is along this control's travel, 0..1, or null for a
    // relative one.  That is the whole difference between the two kinds: an
    // absolute control jumps to the press and follows the pointer from there,
    // a relative one drags from wherever it already was.  The knob is
    // relative; the fader and the slider answer with their own geometry.
    percentAt(e) {return null},


    setPercent(percent) {
      const value = this.getUnscaledValue(Math.max(0, Math.min(1, percent)))
      if (value == this.value) return

      this.sendValue(this.value = value)
      this.config.value = value          // the live mirror the config keeps
    },


    onPointerMove(e) {
      if (!this.dragging) return
      if (this.mod) return this.modMove(e)

      this.setPercent(this.percentAt(e) ??
        this.startP + (this.startY - e.clientY) / this.sensitivity)
    },


    // Relative and vertical whatever the control is, so the depth is dragged
    // the same way everywhere -- a fader's own travel belongs to its value
    modMove(e) {
      const percent = this.startP + (this.startY - e.clientY) / this.sensitivity
      const newVal  = Math.max(-1, Math.min(1, percent))

      if (newVal == this.modValue) return

      this.sendMod(this.modValue = newVal)
      this.config.mod = newVal
    },


    onPointerUp() {
      if (!this.dragging) return
      this.dragging = false

      if (!this.mod) return this.valueChange(this.startV, this.value)

      this.mod = false
      if (this.startV != this.modValue)
        this.modChange(this.startV, this.modValue)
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


    learnMIDI() {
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


    onCtrlMenu(e) {
      if (this.edit) return
      e.preventDefault()
      e.stopPropagation()       // not the component's menu -- this one

      if (this.menuOn) return this.$refs.menu.open(e)
      this.menuOn = true        // ...laid down on first use (see `menuOn`)
      this.$nextTick(() => this.$refs.menu?.open(e))
    },


    onMenuPick(item) {
      switch (item.name) {
      case 'edit':  return this.startEdit()
      case 'learn': return this.learnMIDI()
      case 'unmap': return this.unmapMIDI()

      case 'reset': {
        const start = this.value
        const end   = this.spec.default || 0
        if (start != end) this.valueChange(start, end)
        return
      }

      case 'clearMod':
        if (!this.modValue) return
        this.modChange(this.modValue, undefined)
        this.modValue = undefined
      }
    },


    // Opened from the control's own menu now, rather than by Ctrl-click
    startEdit() {this.edit = true},


    endEdit() {this.edit = false},


    // Both go through the same commands the gestures do, so an edit made here
    // undoes with the rest.  The depth is mirrored locally as the shift-drag
    // and the shift-double-click do, rather than waiting for the round trip.
    onEditValue(value) {this.valueChange(this.value, this.clamp(value))},


    onEditMod(mod) {
      this.modChange(this.modValue, mod)
      this.modValue = mod
    },


    // Offset is the only mode with a depth, and one of 0 would be a wire that
    // does nothing -- so picking it with none set opens it full.
    onEditMode(mode) {
      if (mode == this.modMode) return

      if (mode == 'offset' && !this.modValue) this.onEditMod(1)
      this.setValue('modMode', this.modeValue, mode)
      this.modeValue = mode
    },
  }
}

export default BaseCtrl
</script>


<template lang="pug">
.base-ctrl(:class="[klass, {learning}]", @pointerdown="onPointerDown",
  @pointermove="onPointerMove", @pointerup="onPointerUp",
  @pointercancel="onPointerUp", @contextmenu="onCtrlMenu")

  slot {{display}}

  PopupMenu(v-if="menuOn", ref="menu", :label="ui.label || port",
    :menu="ctrlMenu", @select="onMenuPick")

  CtrlDialog(v-if="edit", :label="ui.label || port", :spec="spec",
    :format="spec.format || 'float'", :value="value", :mod="modValue",
    :mode="modMode", :base="modBase", :depth="modDepth",
    :midi="config.midi", :learning="learning",
    @value="onEditValue", @mod="onEditMod", @mode="onEditMode",
    @learn="learnMIDI", @unmap="unmapMIDI", @close="endEdit")

  //- `noLabel` is a control that says what it is by where it sits: the only
    knob on a 1x1 face, under a select naming the mode.  A flag rather than an
    empty `label`, which is also what the help box titles itself with.
  .base-ctrl-label(v-if="!ui.noLabel") {{ui.label || port}}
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

  .base-ctrl-label
    font-size 9pt
    text-align center
    white-space nowrap
    margin-top -4px
    text-transform capitalize
</style>
