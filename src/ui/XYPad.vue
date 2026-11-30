<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import MsgType      from '../engine/MsgType.js'
import PopupMenu    from '../components/PopupMenu.vue'
import portGesture  from './portGesture.js'
import voiceDraw    from './voiceDraw.js'
import panel        from '../components/panelState.js'
import {modSpan}    from './modSpan.js'
import {elBinds, elRefs} from '../engine/Compound.js'
import {destsOf, elComp} from './portDests.js'
import {voiceColor, soloColor, accent} from './voiceColor.js'
import {toPercent, fromPercent} from '../engine/portScale.js'
import {armLearn, armedAt, cancelLearn, unmapCtrl} from './ctrlLearn.js'
import {isPrimary, ctrlKey} from './pointer.js'
import {fitCanvas, rescaling} from './Canvas.js'

const PAD = 2      // px kept clear of the edges, so a dot at 0 or 1 is whole
const DOT = 3.5


// Two ports on one surface, driven together: the first the pad binds is its X
// axis and the second its Y.  A pitch against a vowel is what Delay Lama's pad
// was, and it is the shape any pair of related controls wants -- a filter's
// cutoff against its resonance, a pan against a level.
//
// Each axis is an ordinary port, which is the whole point: either can be wired,
// modulated and automated, and the pad DRAWS what a wired signal does to each
// as a band across that axis (ui/modSpan.js -- the same maths a knob's ring
// uses).  Shift-drag sets those depths, as it does on every control here.
//
// It is the first element to bind TWO ports, and it binds them the way every
// control binds its one: `input`/`ref` for the X axis and `more` for the Y (see
// elBinds).  So both are ordinary ports of the component -- named, wireable,
// modulatable, each with its own Configure and MIDI learn -- and the pad itself
// is the connection point for both, a wire meeting the bottom edge for X and
// the left edge for Y (see UIView.anchors).  There are no separate dots; a
// control's connection point has always been the control.
//
// It was a `state` element bound to nothing, reaching its axes as siblings of
// the leaf.  That drew correctly and was a dead end everywhere else: nothing
// declared the two ports, so there was nothing to wire a modulator to, nothing
// behind them for a menu, and deleting some other knob silently orphaned them.
//
// It has two lives and one body: a face control over inner inputs, and the
// surface of the XY Pad component (see audio/XYPad.js), which adds a press that
// gates.
//
// The press is the THIRD port it binds, named and declared exactly as the two
// axes are -- so it is wireable and modulatable like them, and it moves onto a
// compound's face with the rest of the element (see Compound.faceElement).  It
// used to be a port NAME carried on the element and looked up on whatever
// component the pad was drawn on, which is only right on this class's own face:
// dragged onto a compound it found whatever that compound happened to call
// `gate` -- on an instrument, the note gate, so pressing the pad played a note.
//
// `bipolar` was the other such name and is gone outright.  It existed so a pad
// could be aimed one way or both ways at a knob it could not see; a pad reads
// the range of what its output lands on now (see `dests`), and which way a
// signal takes a destination is where that destination's base and depth sit.
// So there is no name left here to resolve against the wrong face.
export default {
  name:      'XYPad',
  panel:     true,
  panelIcon: 'fa-arrows',
  // How many ports this view BINDS.  A view normally binds none and draws a
  // state payload; this one is a control over three -- two axes and the press
  // -- which is what keeps it out of the list of ways to draw a view and into
  // the list of ways to show a port (see FaceEditor.viewsFor and kindsFor).
  binds:     3,
  components: {PopupMenu},
  mixins:     [voiceDraw, portGesture, rescaling()],
  gestureLabel: 'xy pad',


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    config: {type: Object, default: {}},
    ui:     {type: Object, default: {}},
    // Declared so it does NOT fall through to the root as a bare port name:
    // the tooltip is composed here, out of what the axes drive (see `tip`)
    title:  {type: String},
  },


  // Not reactive: a drag owes an edit rather than a render
  created() {
    this.drag      = null
    this.mod       = false
    this.lastClick = 0
  },


  beforeUnmount() {if (this.learning) cancelLearn(this.$root)},


  computed: {
    // The ports this pad binds, in the order it binds them: the primary is X,
    // the first extra is Y, the second the press.  An entry binding fewer is
    // drawn with what it has rather than throwing out of every draw (see
    // `ready`) -- a face pad given no third binding simply does not gate.
    binds() {return elBinds(this.ui)},
    xPort() {return this.binds[0]?.name},
    yPort() {return this.binds[1]?.name},

    // Its own component's ports, not a leaf's -- every port it binds is
    // declared on whatever face it is drawn on (see the note at the top), so
    // this reads the same on a class face and a compound's
    leaf()  {return this.comp},
    xSpec() {return this.spec(this.xPort)},
    ySpec() {return this.spec(this.yPort)},


    // The port the press raises while it is held, or nothing.  A binding like
    // the axes, so it is addressed on whatever face the element is on and
    // cannot pick up a port of that name it was never pointed at.
    gatePort() {return this.binds[2]?.name},

    // Every port the pad itself drives: its two axes and the press, which is
    // as much a control as they are -- it has no widget anywhere else, so this
    // menu is the only way to reach it.
    ports() {return this.binds.map(b => b.name).filter(Boolean)},


    learning() {
      return this.ports.some(p => armedAt(this.compID, p))
    },


    // One flyout a port, each carrying what a control's own menu carries --
    // the same actions, pointed at a named port.  A flat menu would have to say
    // "Configure vowel" ten times over; this says which axis once.
    padMenu() {
      return this.ports.map(port => ({label: port, items: this.portMenu(port)}))
    },

    // The ports this view draws, for liveInputs -- which are named on the
    // ELEMENT rather than fixed by the class, so the computed is overridden
    livePorts() {
      return [this.xPort, this.yPort].filter(p => p != undefined)
    },


    ready() {return !!this.xSpec && !!this.ySpec},


    // One entry per sounding voice, newest last (see voiceDraw).  Both axes
    // scaled to 0..1 here, so nothing below this knows a port has a curve.
    dots() {
      if (!this.ready) return []

      return this.voiceDraws(this.xPort, vo => ({
        x: toPercent(this.xSpec, this.liveAt(this.xPort, vo, 0)),
        y: toPercent(this.ySpec, this.liveAt(this.yPort, vo, 0)),
      }))
    },


    // Where the controls are SET, which is where a drag moves from and where
    // the modulation bands depart from -- not where the DSP ended up
    setAt() {
      if (!this.ready) return {x: 0, y: 0}

      return {x: toPercent(this.xSpec, this.xSpec.value ?? 0),
        y: toPercent(this.ySpec, this.ySpec.value ?? 0)}
    },


    spans() {
      if (!this.ready) return null

      return {
        x: modSpan(this.xSpec, this.setAt.x, this.xSpec.mod,
          this.xSpec.modMode),
        y: modSpan(this.ySpec, this.setAt.y, this.ySpec.mod,
          this.ySpec.modMode),
      }
    },


    // What the readout says: where each axis IS.  Where the pad is, never where
    // the pointer happens to be -- what the pointer would do is not a value
    // yet, and a pad you have to touch to read is one you cannot read at all,
    // since touching an absolute control moves it.
    //
    // In the DESTINATION's units where the axis has one: a raw 0..1 says
    // nothing about a filter it is sweeping.  The position maps across the span
    // that destination will traverse, which is why the span has to be the whole
    // excursion and not half of it (see portDests.reachOf) -- the mapping is
    // linear in the destination's own percent, so `fromPercent` over its range
    // and scale lands on exactly the value the DSP will use.
    //
    // What the DSP USED, so a modulated axis reads where it actually sits
    // rather than where its own control was left.
    reading() {
      if (!this.ready) return null

      return this.binds.slice(0, 2).map((b, i) => {
        const spec = this.spec(b.name)
        const at   = this.live(b.name, 0)
        const d    = this.dests[i]

        if (!d) return this.$fmts[spec?.format || 'float'].format(at)

        const to = {min: d.min, max: d.max, scale: d.scale}
        return this.$fmts[d.unit || 'float']
          .format(fromPercent(to, toPercent(spec, at)))
      })
    },


    // What each axis DRIVES, if the component this pad stands for sends that
    // axis onward: the port it lands on, named and ranged in its own units (see
    // ui/portDests.js).  Which is the whole reason a pad no longer has to be
    // told what it is attached to -- it can ask.
    //
    // Asked of the leaf, not of the face: on a compound the element is bound to
    // an inner port and it is that component's output that goes somewhere.  A
    // pad wired straight to two ports of some other component has no output of
    // its own in between, so it gets nothing and reads as it always did.
    dests() {
      return this.binds.map(b => {
        const ref = elRefs(b)[0]

        return destsOf(elComp(this.compID, {ref: b.ref}),
          ref ? ref.port : b.name)[0] ?? null
      })
    },


    // ...and which axis is which, since two numbers alone do not say.  Named
    // after what it DRIVES where that is known -- a pad on a filter's cutoff
    // says so -- and by its own port otherwise.
    axisNames() {
      return this.binds.slice(0, 2).map((b, i) => this.dests[i]?.label ??
        (this.spec(b.name)?.label || b.name))
    },


    // Both axes and the span each opens, as the tooltip.  Not along the edges:
    // two names and two ranges is more text than a pad has room for without
    // covering the surface it is describing, and a name does not change while
    // you use it.  What does change stays on the face (see `reading`).
    tip() {
      if (!this.ready) return this.title

      const rows = this.axisNames.map((name, i) => {
        const d = this.dests[i]
        if (!d) return `${'XY'[i]}  ${name}`

        const fmt = this.$fmts[d.unit || 'float']
        return `${'XY'[i]}  ${name}  ` +
          `${fmt.format(d.min)} .. ${fmt.format(d.max)}`
      })

      // An authored title says what the pad is FOR, which the axes do not
      if (this.ui.title) rows.unshift(this.ui.title)

      return rows.join('\n')
    },
  },


  // `menuOn` lays the popup down on first use: Popup teleports to the body, so
  // mounting one per pad would leave a hidden div for every one on screen
  data() {return {menuOn: false}},


  methods: {
    // A bound port's spec, on whatever face this element sits on
    spec(name) {return this.comp?.inputs?.[name]},


    // portGesture commits through this.  Both axes are ports of the component
    // itself, so each is written the ordinary way rather than as a sibling of
    // something else -- which is the whole difference the rebind made.
    setSib(port, end, start = this.comp?.inputs?.[port]?.value) {
      if (start === end) return
      this.$root.command('set-value',
        {id: this.compID, port, key: 'value', start, end})
    },


    // --- the port menu ------------------------------------------------------
    portMenu(port) {
      const cfg   = this.comp?.inputs?.[port]
      const items = [{name: 'edit', port, label: 'Configure…'},
        {name: 'reset', port, label: 'Reset to default'}]

      if (cfg?.mod != undefined)
        items.push({name: 'clearMod', port, label: 'Clear modulation'})

      items.push({name: 'learn', port,
        label: armedAt(this.compID, port) ? 'Listening…' : 'Learn control'})

      if (cfg?.midi != undefined)
        items.push({name: 'unmap', port, src: 'midi', label: 'Clear MIDI'})

      if (cfg?.pad != undefined)
        items.push({name: 'unmap', port, src: 'pad', label: 'Clear gamepad'})

      return items
    },


    onCtrlMenu(e) {
      if (!this.ready) return
      e.preventDefault()
      e.stopPropagation()       // not the component's menu -- this one

      if (this.menuOn) return this.$refs.menu.open(e)
      this.menuOn = true
      this.$nextTick(() => this.$refs.menu?.open(e))
    },


    onMenuPick(item) {
      const port = item.port
      const cfg  = this.comp?.inputs?.[port]
      if (!cfg) return

      switch (item.name) {
      case 'edit':
        return panel.claimCtrl({id: this.compID, comp: this.comp, ui: this.ui,
          port, label: port})

      case 'learn': return armLearn(this.$root, this.compID, port, cfg)
      case 'unmap':
        return unmapCtrl(this.$root, this.compID, port, cfg, item.src)

      case 'reset': {
        this.hold(port)
        this.send(port, cfg.default ?? 0)
        return this.commit()
      }

      case 'clearMod':
        if (cfg.mod == undefined) return
        return this.$root.command('set-value', {id: this.compID, port,
          key: 'mod', start: cfg.mod, end: undefined})
      }
    },


    // Client coords -> 0..1 on each axis, y counted UP as an axis is read
    at(e) {
      const c   = this.$refs.canvas
      const box = c.getBoundingClientRect()
      const w   = Math.max(1, box.width - 2 * PAD)
      const h   = Math.max(1, box.height - 2 * PAD)

      return {
        x: Math.min(1, Math.max(0, (e.clientX - box.left - PAD) / w)),
        y: Math.min(1, Math.max(0, 1 - (e.clientY - box.top - PAD) / h)),
      }
    },


    // --- gestures -----------------------------------------------------------

    // ABSOLUTE, unlike a knob: a pad is a position, so it jumps to the press
    // and follows from there.  That is what makes it worth having over two
    // knobs -- one gesture reaches any pair of values.
    onPointerDown(e) {
      // Ctrl belongs to the SURFACE -- it is the grid's copy drag, and a
      // component has to be copy-draggable by any part of itself.  A right
      // press is left alone so the component's own menu can open.
      if (ctrlKey(e) || !isPrimary(e) || !this.ready) return

      e.preventDefault()
      e.stopPropagation()
      this.$el.setPointerCapture(e.pointerId)

      // The second click of a double RESETS, and is caught here rather than
      // off a `dblclick` event: by the time that fires the first click has
      // already moved the pad, leaving two entries in the history for one
      // gesture (BaseCtrl times it the same way).
      const now  = Date.now()
      const last = this.lastClick
      this.lastClick = now
      if (now - last < 400) return this.reset()

      // Shift-drags the modulation DEPTHS instead of the values: how far a
      // wired signal may take each axis, -1..1 of its travel.  The one place
      // a modifier is read directly, because it is the one documented
      // exception to what Shift means (docs/Mouse_Input.md) -- and the same
      // gesture every other control offers, so a pad that lacked it would be
      // the only control where Shift does nothing.
      this.mod  = e.shiftKey
      this.drag = this.at(e)

      if (this.mod)
        this.from0 = {x: this.xSpec.mod ?? 0, y: this.ySpec.mod ?? 0}
      else {
        this.apply(this.drag)
        this.gate(1)
      }
    },


    // On while the pad is leant on, off when it lifts -- the same contract as
    // Momentary, and sent the same way: straight to the worker, never through
    // `set-value`.  A press is a performance and not an edit; the port is back
    // where it started by the time it is over, and two undo entries per press
    // would be nothing but noise (see ui/ButtonCtrl.vue, `hold`).
    //
    // Not raised by a Shift drag, which sets modulation depths rather than
    // playing anything, and not by the double-click reset -- that returns
    // before there is a drag to end, so a gate raised there would stick on.
    gate(v) {
      const cfg = this.gatePort && this.comp.inputs[this.gatePort]
      if (!cfg || cfg._index == undefined) return

      this.$root.engine.sendMsg(MsgType.VALUE, cfg._index, v)
      cfg.value = v
    },


    onPointerMove(e) {
      if (!this.ready) return

      const at = this.at(e)

      if (!this.drag) return

      if (this.mod) {
        // Relative, and signed: dragging away from where the control sits
        // opens the reach in that direction
        this.sendMod(this.xPort, this.from0.x + at.x - this.drag.x)
        this.sendMod(this.yPort, this.from0.y + at.y - this.drag.y)

      } else this.apply(at)

      this.redraw()
    },


    // The gate falls FIRST and unconditionally: a press that never became a
    // drag still has to let go, and a capture lost mid-gesture arrives here too
    onPointerUp() {
      this.gate(0)
      if (!this.drag) return
      this.drag = null

      if (this.mod) this.commitMod()
      else this.commit()

      this.mod = false
    },


    // A double-click resets both axes, as it does on every value here
    reset() {
      this.hold(this.xPort, this.yPort)
      for (const p of [this.xPort, this.yPort])
        this.send(p, this.comp.inputs[p].default ?? 0)

      this.commit()
      this.redraw()
    },


    apply(at) {
      this.hold(this.xPort, this.yPort)
      this.send(this.xPort, fromPercent(this.xSpec, at.x))
      this.send(this.yPort, fromPercent(this.ySpec, at.y))
    },


    // The depth rides on its own message index, so it lands per sample the way
    // a value does (see BaseCtrl.sendMod).  portGesture's hold/commit records
    // one key only -- the value -- so this pair keeps its own before-state and
    // writes its own undo entry.
    sendMod(port, depth) {
      const cfg = this.comp?.inputs?.[port]
      if (!cfg || cfg._modIndex == undefined) return

      depth = Math.min(1, Math.max(-1, depth))
      this.$root.engine.sendMsg(MsgType.VALUE, cfg._modIndex, depth)
      cfg.mod = depth
    },


    commitMod() {
      const moved = [[this.xPort, this.from0.x], [this.yPort, this.from0.y]]
        .filter(([p, was]) => was !== this.comp?.inputs?.[p]?.mod)

      if (!moved.length) return

      this.$root.command('begin-block', this.$options.gestureLabel)

      for (const [port, was] of moved)
        this.$root.command('set-value', {id: this.compID, port, key: 'mod',
          start: was, end: this.comp.inputs[port].mod})

      this.$root.command('end-block')
    },


    // --- drawing ------------------------------------------------------------

    // The reach a wired signal opens up, as a band across each axis.  Drawn
    // before the dots, since the dots are where a voice actually landed inside
    // it.
    bands(ctx, w, h) {
      const s = this.spans
      if (!s) return

      ctx.fillStyle = accent(this.hue)
      ctx.globalAlpha = 0.14

      for (const [axis, sp] of [['x', s.x], ['y', s.y]]) {
        if (!sp.depth) continue

        const a = Math.min(sp.base, sp.base + sp.depth)
        const b = Math.max(sp.base, sp.base + sp.depth)

        if (axis == 'x') ctx.fillRect(this.px(a, w), 0,
          Math.max(1, this.px(b, w) - this.px(a, w)), h)
        else ctx.fillRect(0, this.py(b, h), w,
          Math.max(1, this.py(a, h) - this.py(b, h)))
      }

      ctx.globalAlpha = 1
    },


    px(v, w) {return PAD + v * (w - 2 * PAD)},
    py(v, h) {return h - PAD - v * (h - 2 * PAD)},


    grid(ctx, w, h) {
      ctx.strokeStyle = '#2a2a2a'
      ctx.lineWidth   = 1
      ctx.beginPath()

      for (let i = 1; i < 4; i++) {
        ctx.moveTo(this.px(i / 4, w), 0)
        ctx.lineTo(this.px(i / 4, w), h)
        ctx.moveTo(0, this.py(i / 4, h))
        ctx.lineTo(w, this.py(i / 4, h))
      }

      ctx.stroke()
    },


    // One voice, with cross hairs out to the edges so a value can be read off
    // the axes rather than guessed from a dot in the middle of a square
    dot(ctx, d, w, h, live) {
      const x = this.px(d.x, w)
      const y = this.py(d.y, h)

      ctx.strokeStyle = voiceColor(d.vo, live ? 0.45 : 0.18, 62, this.hue)
      ctx.lineWidth   = 1
      ctx.beginPath()
      ctx.moveTo(0, y)
      ctx.lineTo(w, y)
      ctx.moveTo(x, 0)
      ctx.lineTo(x, h)
      ctx.stroke()

      ctx.fillStyle = voiceColor(d.vo, live ? 1 : 0.4, 62, this.hue)
      ctx.beginPath()
      ctx.arc(x, y, live ? DOT : DOT * 0.7, 0, Math.PI * 2)
      ctx.fill()
    },


    draw() {
      const c = this.$refs.canvas
      if (!c) return
      const {ctx, w, h} = fitCanvas(c)
      if (!w || !h) return

      ctx.clearRect(0, 0, w, h)
      ctx.fillStyle = '#161616'
      ctx.fillRect(0, 0, w, h)

      this.grid(ctx, w, h)
      this.bands(ctx, w, h)

      // An empty pad still draws its frame and its grid: a transparent canvas
      // reads as broken rather than as idle
      const dots = this.dots
      for (let i = 0; i < dots.length; i++)
        this.dot(ctx, dots[i], w, h, i == dots.length - 1)

      ctx.strokeStyle = soloColor(this.hue, 0.25)
      ctx.lineWidth   = 1
      ctx.strokeRect(0.5, 0.5, w - 1, h - 1)
    },
  },
}
</script>

<template lang="pug">
.xy-pad(:class="{learning}", :title="tip", @pointerdown="onPointerDown",
  @pointermove="onPointerMove", @pointerup="onPointerUp",
  @pointercancel="onPointerUp", @lostpointercapture="onPointerUp",
  @contextmenu="onCtrlMenu")
  canvas(ref="canvas")

  PopupMenu(v-if="menuOn", ref="menu", label="Axes", :menu="padMenu",
    @select="onMenuPick")

  //- Where each axis IS, in the units of whatever it drives (see `reading`).
    What they are NAMED is in the tooltip: a name does not change while the pad
    is in use, and two of them plus their ranges cover the surface they
    describe (see `tip`).
  .xy-read(v-if="reading") {{reading.join(', ')}}
</template>


<style lang="stylus">
.xy-pad
  display flex
  position relative
  background #000
  overflow hidden
  min-height 0
  flex 1
  height 100%
  width 100%

  canvas
    flex 1
    min-height 0
    width 100%
    height 100%
    display block

  &.learning
    outline 1px solid #ffb060

  //- Takes no pointer: the move it would swallow is the one that positions the
  //- pad.  Top right, clear of a dot at either axis's low end.
  .xy-read
    position absolute
    top 2px
    right 3px
    font 9px/1.2 monospace
    color #cfcfcf
    pointer-events none
    white-space nowrap
</style>
