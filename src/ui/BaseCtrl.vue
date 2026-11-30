<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import PopupMenu  from '../components/PopupMenu.vue'
import MsgType    from '../engine/MsgType.js'
import {isPrimary, ctrlKey} from './pointer.js'
import panel      from '../components/panelState.js'
import {armLearn, armedAt, cancelLearn, unmapCtrl} from './ctrlLearn.js'
import {elSpec}  from '../components/uiElement.js'
import {marksOf} from './voiceValues.js'
import {modSpan, modModeOf} from './modSpan.js'
import {portSub}  from './portSub.js'
import {round, clamp, toPercent, fromPercent, restPercent, glides}
  from '../engine/portScale.js'


const BaseCtrl = {
  name: 'BaseCtrl',
  components: {PopupMenu},


  props: {
    compID: {type: String},
    // What the control is ON, for the panel its menu opens -- which reads the
    // port off the component and issues the same commands this does
    comp:   {type: Object},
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
    learning()  {return armedAt(this.compID, this.port)},


    // What a connected signal does here, and what that draws as: it moves the
    // control `modDepth` of its travel from `modBase`.  The maths is in
    // ui/modSpan.js, shared with every other control that draws a reach -- it
    // has to answer exactly what BufferEngine._span does, or the ring promises
    // one sweep and the DSP performs another.
    modMode()  {return modModeOf(this.modValue, this.modeValue)},
    span()     {return modSpan(this.spec, this.percent, this.modValue,
      this.modeValue)},
    modBase()  {return this.span.base},
    modDepth() {return this.span.depth},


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
        {name: 'learn', label: this.learning ? 'Listening…' : 'Learn control'})

      if (this.config.midi)
        menu.push({name: 'unmap', src: 'midi', label: 'Clear MIDI'})

      if (this.config.pad)
        menu.push({name: 'unmap', src: 'pad', label: 'Clear gamepad'})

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
      // Whether this control's menu has been laid down yet.  `Popup` renders
      // with `v-show` and teleports to the body, so mounting one per control
      // would leave a hidden div for every knob in the app -- the palette
      // alone draws ninety components' worth.  Laid down on the first
      // right-click and kept, which costs one per control ever used.
      menuOn:       false,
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

    // Only a modulated port is worth watching: raw, what the DSP used is the
    // value the control already shows.  Set up after the three above, so the
    // first evaluation sees the mode the port is actually in.
    //
    // Through portSub because the two things this got wrong by hand are the two
    // it does: it follows `_index` when a load or a re-point moves it, and it
    // lets go on unmount.  The listener it used to leave behind kept the
    // mailbox off zero, which is what stopped a LATER knob's SUB from ever
    // being sent -- the dead voice bars (see ui/portSub.js).
    //
    // What the DSP used is forgotten with the subscription that fed it, which
    // covers both the port going raw and its index moving.
    this.stopSub = portSub(this, () => this.modEnabled
      ? [{key: 'value', index: this.config._index}] : [],
    {live: true,
      message: (key, msg) => this.onValueMsg(msg),
      drop:    () => this.actualVoices = undefined})
  },


  beforeUnmount() {
    this.onPointerUp()
    this.stopSub?.()
    if (this.learning) cancelLearn(this.$root)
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
    sendValue(value) {
      this.$root.engine.sendValue(this.config._index, value, glides(this.spec))
    },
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
    // owned by CtrlMap, which follows `config.midi` and `.pad` on it.  Both of
    // these just write that, and the live mapping follows.
    //
    // The arming lives outside the control because the config panel arms the
    // same port and cannot reach it -- what is left here is the outline the
    // knob wears while it listens (see ctrlLearn.js).
    unmapCtrl(src) {
      unmapCtrl(this.$root, this.compID, this.port, this.config, src)
    },


    learnCtrl() {
      armLearn(this.$root, this.compID, this.port, this.config)
    },


    onCtrlMenu(e) {
      e.preventDefault()
      e.stopPropagation()       // not the component's menu -- this one

      if (this.menuOn) return this.$refs.menu.open(e)
      this.menuOn = true        // ...laid down on first use (see `menuOn`)
      this.$nextTick(() => this.$refs.menu?.open(e))
    },


    onMenuPick(item) {
      switch (item.name) {
      case 'edit':  return this.startEdit()
      case 'learn': return this.learnCtrl()
      case 'unmap': return this.unmapCtrl(item.src)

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


    // Opened from the control's own menu, and into the bottom panel rather
    // than a dialog over the graph: the help panel answers for whatever the
    // pointer is over, and a dialog is not somewhere it can look.
    startEdit() {
      panel.claimCtrl({id: this.compID, comp: this.comp, ui: this.ui,
        port: this.port, label: this.ui.label || this.port})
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
