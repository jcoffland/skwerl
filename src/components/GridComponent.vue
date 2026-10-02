<script>
import GridPort         from './GridPort.vue'
import PopupMenu        from './PopupMenu.vue'
import UIView           from './UIView.vue'
import KnobCtrl         from '../ui/KnobCtrl.vue'
import ButtonCtrl       from '../ui/ButtonCtrl.vue'
import SelectCtrl       from '../ui/SelectCtrl.vue'
import SignalPlot       from '../ui/SignalPlot.vue'
import SpectrumAnalyzer from '../ui/SpectrumAnalyzer.vue'
import SampleFace       from '../ui/kinds/sample/SampleFace.vue'
import {uiCell}         from '../engine/Compound.js'
import {growShown, growDim, growCount, growHit} from '../engine/grow.js'
import {SAVABLE}        from '../engine/mediaSave.js'
import {compHelp}       from './uiElement.js'
import {cpuColor, SPIKE} from '../ui/cpuColor.js'
import {isPrimary} from '../ui/pointer.js'
import {layoutOf} from '../engine/layout.js'


// The tail of every component menu.  All three act on the SELECTION, which by
// the time a menu is open includes this component (see onContextMenu), so they
// read the same whether one component was picked or twenty.
const CLIP_ITEMS = [
  {type: 'separator'},
  {name: 'copy',   label: 'Copy',   icon: 'Copy'},
  {name: 'cut',    label: 'Cut',    icon: 'Scissors'},
  {name: 'delete', label: 'Delete', icon: 'Trash2'},
]


export default {
  name:   'GridComponent',
  inject: {
    portMap: {default: null},
    onFace:  {default: false},   // this is the face being edited (FaceEditor)
    faceEdit: {default: true},   // ...and it is editable right now, not live
  },


  components: {
    GridPort,
    PopupMenu, UIView,
    KnobCtrl, ButtonCtrl,  SelectCtrl,
    SignalPlot, SpectrumAnalyzer, SampleFace
  },


  props: {
    id:         {type: String,   default:  ''},
    comp:       {type: Object,   required: true},
    gridSize:   {type: Number,   default:  80},
    isSelected: {type: Boolean,  default:  false},
    positioned: {type: Boolean,  default:  true},   // false: render in-flow (panels)
    noMenu:     {type: Boolean,  default:  false},   // disable the context menu
    wired:      {type: Object,   default:  null},   // its wired input ports
    dragging:   {type: Boolean,  default:  false},  // the pointer is carrying it
    moved:      {type: Object,   default:  null},   // where a drag has pushed it
  },


  // The strip the context menu was opened over, or -1, and what this component
  // could be swapped for -- both worked out when the menu opens (see
  // onContextMenu), since the menu itself is built for every component on the
  // grid on every render and the swaps are a scan over every type there is.
  data() {return {menuStrip: -1, swaps: []}},


  computed: {
    // Where this component sits and how big it is (see engine/layout.js) --
    // or where a drag in progress has pushed it.  Beside the component and not
    // a moved copy of it: a new `comp` is new to every face on it, and each
    // redrew in full on every dragover the push lasted (see Grid.pushedOf).
    at() {return this.moved ? {...layoutOf(this.comp), ...this.moved} : layoutOf(this.comp)},

    // Where what this component IS is written: its class, or the library entry
    // it stands for.  Titled by the name it shows, since that is what a reader
    // is pointing at -- a renamed instance is still a Filter.
    helpOf() {
      const chain = compHelp(this.comp)
      if (!chain.length) return null

      return {chain, label: this.comp.name ?? this.comp.type}
    },


    // A linked compound whose library is not loaded: there is no face to draw,
    // so it says which reference is dangling.  It keeps its place and its
    // reference either way -- loading the library brings the component back
    // (see expandRefs).
    missing() {
      const ref = this.comp._missing && this.comp.ref
      return ref ? `${ref.lib} / ${ref.name}` : null
    },


    // The components this menu acts on, where that is more than the one it was
    // opened over: a right press selects what it landed on unless it was
    // already picked, so a selection of several IS the menu's subject (see
    // onContextMenu).  Null for the ordinary one-component menu.
    multi() {
      const sel = this.$parent.selection
      if (!sel || sel.size < 2 || !sel.has(this.id)) return null

      const comps = this.$parent.components
      return [...sel].map(id => ({id, comp: comps[id]})).filter(e => e.comp)
    },


    menuLabel() {
      return this.multi ? `${this.multi.length} components`
        : this.comp.name ?? this.comp.type
    },


    menu() {
      // Many components: only what applies to all of them.  Active is checked
      // where ANY of them is, and one click takes the whole selection to the
      // other state -- a mixed selection reported as off, each component
      // flipping to its own opposite, is how you end up with it still mixed.
      if (this.multi)
        return [
          {name: 'active', label: 'Active', type: 'check',
            active: this.anyActive(this.multi)},
          ...CLIP_ITEMS,
        ]

      const items = [
        {
          name:  'active',
          label: 'Active',
          type:  'check',
          active: !this.comp.disabled,
        },
      ]

      // The strip the menu was opened over, where the component has strips at
      // all and more than one of them.  Deleting one takes its wires with it,
      // and the ones above it come down a place (see Grid.delStrip) -- which is
      // why it names the strip rather than saying "delete strip": the number is
      // the whole of what makes it unambiguous.
      if (0 <= this.menuStrip && 1 < growCount(this.comp))
        items.push({name: 'del-strip', icon: 'ListMinus',
          label: `Delete ${this.comp.grow.noun ?? 'strip'} ` +
            `${this.menuStrip + 1}`})

      // Only where it means anything: a component that renders differently in
      // every voice, or a compound that may contain one.  Pinned, it runs once
      // and every voice hears the same thing.
      if (this.comp.perVoice || this.comp.type == 'compound')
        items.push({
          name:   'shared',
          label:  'Shared across voices',
          type:   'check',
          active: !!this.comp.shared,
        })

      // Laying out this component's face, wherever its face lives -- the same
      // thing the inspector's Edit button does, offered by the same rule, so a
      // component that can be edited says so in both places (see
      // App.canEditFace).  This is the ONLY way into a compound now: the
      // double-click that used to drill in is gone.
      // A class's face is a LAYOUT -- its ports and what they do are in its
      // source -- where a compound's is the component: editing one opens the
      // library entry or drills in, so what it says has to be the difference
      // (see App.editFace).
      if (this.$root.canEditFace(this.comp))
        items.push({name: 'edit-face', icon: 'SquarePen',
          label: this.comp.type == 'compound' ? 'Edit Component' : 'Edit Face'})

      if (this.comp.type == 'compound') {
        // A linked compound is a black box: import it to get its internals
        if (this.comp.ref)
          items.push({name: 'import', label: 'Import', icon: 'PackageOpen'})
        else items.push({name: 'ungroup', label: 'Ungroup', icon: 'Ungroup'})

        items.push({name: 'save-lib', label: 'Save to Library…', icon: 'Save'})
      }

      // A component whose data is a library kind in its own right (a curve, a
      // set of patterns) can put it there
      if (SAVABLE[this.comp.type])
        items.push({name: 'save-media', label: 'Save to Library…', icon: 'Save'})

      // Everything that could stand in for it: same category, and every port it
      // is actually using (see engine/replace.js).  A row with children is only
      // a way in to them, so the parent needs no name of its own.
      if (this.swaps.length)
        items.push({label: 'Replace with', icon: 'Replace',
          items: this.swaps.map(s =>
            ({name: 'replace', label: s.label, config: s.config}))})

      items.push(...CLIP_ITEMS)

      return items
    },


    dims() {
      return {
        x: this.at.x      * this.gridSize,
        y: this.at.y      * this.gridSize,
        w: this.at.width  * this.gridSize,
        h: this.at.height * this.gridSize,
      }
    },


    style() {
      const style = {
        width:  `${this.dims.w}px`,
        height: `${this.dims.h}px`
      }

      if (this.id && this.positioned) {
        style.left     = `${this.dims.x}px`
        style.top      = `${this.dims.y}px`
        style.position = 'absolute'
      }

      // What this component costs the audio thread, while that is being
      // measured.  Outside the wrapper, which keeps its own selection ring.
      if (this.cpu) {
        const color = cpuColor(this.cpu)
        style.boxShadow = `0 0 0 2px ${color}, 0 0 7px ${color}`
      }

      return style
    },


    // Zero, and so no ring at all, for everything under the ramp's floor: the
    // point is to find the few components that cost something.
    //
    // The engine reports leaves by their full path; the grid names them
    // relative to whatever compound is open, so the prefix goes back on.
    cpu() {
      if (!this.id) return 0

      const base = this.$root.activePath?.() ?? ''
      return this.$root.cpu?.[base ? `${base}/${this.id}` : this.id] ?? 0
    },


    // Took a quarter of a block or more in one block.  A dropout comes from a
    // block like that, so it reads differently from steadily expensive.
    spiking() {return !!(this.cpu & SPIKE)},


    uiStyle() {
      return {
        width:  `${this.uiBlock.w * this.at.width}px`,
        height: `${this.uiBlock.h * this.at.height}px`,
      }
    },


    uiBlock() {return uiCell(this.comp, this.gridSize)},


    // A growing component draws only the strips its count reveals, and greys
    // the ones nothing is feeding (see engine/grow.js).  Where each is drawn was
    // settled when the face was built.  The element's own index comes along: it
    // is what the face editor addresses an element by, so it cannot be the
    // filtered one.
    shownUI() {
      return (this.comp.ui || [])
        .map((el, i) => ({el, i, dim: growDim(this.comp, el, this.wired)}))
        .filter(({el}) => growShown(this.comp, el, this.wired))
    },


    modulation() {
      for (let port of Object.values(this.comp.inputs))
        if (port.type != 'audio') return true
    },
  },


  watch: {
    dims: {
      immediate: true,
      handler() {
        if (this.id) this.portMap.setCompDims(this.id, this.dims)
      },
    }
  },


  beforeUnmount() {this.portMap.delComp(this.id)},


  methods: {
    isPortActive(port, out = false) {
      const fn = this.$parent.isPortActive
      if (fn) return fn({id: this.id, port, out})
    },


    // A compound's size is part of its face, so it's resized where the face is
    // edited -- not from the grid, where a library instance can't own a size.
    // And only while it IS being edited: out of edit mode the face is the live
    // component, which nothing on the grid can be resized from either.
    // A face being laid out is always resizable: the size IS part of what is
    // being decided there, and a class that declares no range on the grid still
    // has one to set here (see FaceEditor's Width and Height).
    canResize() {
      if (this.onFace) return this.faceEdit

      return this.comp.resize != undefined && this.comp.type != 'compound'
    },


    startResize(e) {
      if (isPrimary(e)) this.$emit('start-resize', e, this.id)
    },


    // Where the menu was opened, as the strip it landed on.  Measured against
    // the UI box rather than the component's: the header and the chrome are not
    // part of the face, and a lane half a cell tall is nowhere near where the
    // whole box would put it.  A fraction of it, since the grid's zoom scales
    // what is on screen.
    onContextMenu(e) {
      const r = this.$refs.ui?.getBoundingClientRect()

      this.menuStrip = r ?
        growHit(this.comp, {x: (e.clientX - r.left) / r.width,
          y: (e.clientY - r.top) / r.height}) : -1

      // Select it first, unless it is already in the selection -- a menu that
      // deletes a strip or ungroups while the inspector and the selection ring
      // point at another component is how you act on the wrong one.  The press
      // itself cannot do this: `onComponentPointerDown` takes the left button
      // only, so a right press never reaches the grid at all.
      if (!this.$parent.isSelected?.(this.id)) this.$parent.groupSelect?.(this.id)

      this.swaps = this.multi ? [] :
        (this.$parent.replacementsFor?.(this.id) ?? [])

      this.$refs.menu.open(e)
    },


    anyActive(els) {return els.some(e => !e.comp.disabled)},


    onMenu(item) {
      switch (item.name) {
      case 'replace':
        this.$parent.replaceComponent?.(this.id, item.config)
        break

      case 'active': {
        // One list either way, and one target state for all of it, taken from
        // what the check was showing (see menu)
        const els = this.multi ?? [{id: this.id, comp: this.comp}]
        const end = this.anyActive(els)   // any active: turn them all off
        const many = 1 < els.length

        if (many) this.$parent.command('begin-block', 'set active')

        for (const {id, comp} of els)
          if (!!comp.disabled != end)
            this.$parent.command('set-value',
              {id, key: 'disabled', start: comp.disabled, end})

        if (many) this.$parent.command('end-block')
        break
      }

      case 'shared': {
        const was = !!this.comp.shared
        this.$parent.command('set-value',
          {id: this.id, key: 'shared', start: was, end: !was})
        break
      }

      case 'del-strip':
        this.$emit('del-strip', {id: this.id, at: this.menuStrip})
        break

      // Whatever is picked, which by here includes this component: the press
      // put it in the selection if it was not already there (see onContextMenu)
      case 'copy':   this.$parent.copySelection?.(); break
      case 'cut':    this.$parent.copySelection?.(true); break
      case 'delete': this.$parent.deleteSelection(); break

      case 'ungroup':    this.$emit('ungroup',    this.id); break
      case 'save-media': this.$emit('save-media', this.id); break
      case 'import':    this.$emit('import',    this.id); break
      // Carries the config: the face to lay out may be the library entry's
      // rather than this instance's, which only the config says (see editFace)
      case 'edit-face':
        this.$emit('edit-face', {id: this.id, comp: this.comp}); break
      case 'save-lib':  this.$emit('save-lib',  this.id); break
      }
    },


    onModulation() {
    },
  }
}
</script>


<template lang="pug">
.grid-component(:style="style",
  :class="{selected: isSelected, spiking, dragging, missing: !!missing}",
  @contextmenu.prevent="noMenu || onContextMenu($event)")
  PopupMenu(ref="menu", :label="menuLabel", :menu="menu", @select="onMenu")

  //- What the component itself is, which is also the way back to it: an element
  //- of it declares its own help and this ANSWERS FOR the rest -- the header,
  //- the gaps between the knobs, a decoration lying across the face (see
  //- help/panel.js)
  .component-wrapper(v-help="helpOf", :inert="comp.disabled")
    .component-header
      AudioWaveformIcon.component-modulation(
        v-if="modulation", @click.stop="onModulation")
      .component-title {{comp.name ?? comp.type}}

    .component-body
      .component-missing(v-if="missing")
        .fa.fa-unlink
        label Missing {{missing}}

      .component-ui(v-else, ref="ui", :style="uiStyle")
        UIView(v-for="e of shownUI", :key="e.i", :id="id", :comp="comp",
          :ui="e.el", :uiIndex="e.i", :block="uiBlock", :dim="e.dim",
          :highlight="isPortActive(e.el.input ?? e.el.output, !!e.el.output)")

    .component-resize-grip(v-if="canResize()", @pointerdown.stop="startResize")
</template>


<style lang="stylus">
.grid-component
  display flex
  padding 1.5px
  min-height 0
  border-radius 5px   // shapes the CPU ring, which is an inline box-shadow

  .component-wrapper
    display flex
    flex 1
    flex-direction column
    min-height 0
    min-width 0
    padding-bottom 4px
    cursor move
    border-radius 4px
    background linear-gradient(to bottom, #282828 0, #2e2e2e 20px,
      #2e2e2e calc(100% - 20px), #262626 100%)

    &[inert]
      > *
        filter grayscale(100%) contrast(0.6) brightness(0.5)

    .component-header
      display flex
      height 16px
      padding 0 2px

      .component-modulation
        width 16px
        height 16px
        color #888
        cursor pointer
        opacity 0.7

        &:hover
          opacity 1

        &.active
          opacity 1
          background #ffd700
          box-shadow 0 0 8px #ffd700

      .component-title
        flex 1
        padding 0 2px
        font-size 8pt
        font-weight 600
        color #bbb
        height 16px
        min-width 0
        white-space nowrap
        overflow hidden
        text-overflow ellipsis


    .component-body
      flex 1
      display flex
      min-width 0
      min-height 0
      align-items center
      justify-content center

      .component-ui
        min-width 0
        min-height 0
        display flex
        position relative

      .component-missing
        display flex
        flex-direction column
        align-items center
        gap 4px
        padding 0 4px
        min-width 0
        color #d08080
        font-size 8pt
        text-align center

        label
          overflow hidden
          text-overflow ellipsis

    .component-resize-grip
      content ""
      position absolute
      bottom 1px
      right 1px
      width 16px
      height 16px
      cursor se-resize
      border-radius 3px
      border 3px solid #4a4a4a
      border-left none
      border-top none
      clip-path polygon(100% 15%, 100% 100%, 15% 100%)

  &.selected .component-wrapper
    z-index 50
    box-shadow 0 0 0 2px rgba(#4a9Eff, 0.6)

  // What the pointer is CARRYING, as against what has parted to make room for
  // it: both are moving at once, so a drag has to say which is which (see
  // components/makeRoom.js).  An outline rather than a ring, so it reads over
  // the selection's own -- a dragged component is nearly always selected too.
  &.dragging
    outline 2px dashed rgba(#fff, 0.85)
    outline-offset 3px

  // A link to a library that is not loaded: nothing here works until it is
  &.missing .component-wrapper
    box-shadow inset 0 0 0 1px rgba(#d08080, 0.5)

  // A component that took a quarter of a block in one block.  An outline rather
  // than the ring itself, which is inline and carries the mean.
  &.spiking
    outline 2px solid transparent
    animation cpu-spike 0.5s ease-out infinite

@keyframes cpu-spike
  0%
    outline-color rgba(#fff, 0.8)
    outline-offset 0
  100%
    outline-color rgba(#fff, 0)
    outline-offset 6px
</style>
