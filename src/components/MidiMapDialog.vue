<script>
import Dialog from './Dialog.vue'
import {derivedFace} from '../engine/Compound.js'


// Geometry (px) — MUST match the .mm-* CSS below
const ROWH = 28
const LW   = 230                            // left column width
const GAP  = 80                             // wiring gap
const RW   = 230                            // right column width


// id = "<device>-<channel>-<cc>"; device may itself contain dashes
const parseControl = id => {
  const p = id.split('-')
  return {
    id,
    cc:      +p.at(-1),
    channel: +p.at(-2),
    device:  p.slice(0, -2).join('-'),
  }
}


export default {
  name: 'MidiMapDialog',
  components: {Dialog},


  data() {
    return {
      rev:       0,       // bumped on MIDI control activity (not reactive)
      values:    {},      // controlId -> latest raw value (0-127)
      activeId:  null,    // control flashed while it's being moved
      drag:      null,    // {side:'control'|'target', control?, target?}
      cursor:    {x: 0, y: 0},
      menu:      null,    // {mode, control?, target?, title, x, y, flip}
      hoverComp: null,    // component id whose submenu is open
      subPos:    {x: 0, y: 0},
    }
  },


  computed: {
    midiHandler() {return this.$root.engine?.midiHandler},
    comps()       {return this.$root.graph.components || {}},


    // A component type's default display name, to tell an instance's own name
    // from the one every instance of its class carries
    typeNames() {
      const out = {}
      for (const c of this.$root.engine?.components ?? []) out[c.type] = c.name
      return out
    },


    // Flatten the graph tree into path-id'd components, recursing into compound
    // subgraphs -- a mapping lives on the (possibly nested) real component, so
    // the dialog must walk the whole tree, not just the top level.  The path id
    // (`parent/inner`) is what set-value uses to address the nested component.
    flatComps() {
      const out = []
      const walk = (comps, prefix, names) => {
        for (const [id, comp] of Object.entries(comps || {})) {
          const path = prefix ? `${prefix}/${id}` : id
          const name = [...names, this.compLabel(id, comp)]
          out.push({id: path, comp, name})
          if (comp.type == 'compound') walk(comp.data?.graph?.components, path, name)
        }
      }
      walk(this.comps, '', [])
      return out
    },


    // Every mapped target port (component input carrying a .midi mapping)
    targets() {
      const out = []
      for (const {id, comp, name} of this.flatComps)
        // A compound's face repeats the leaf's port, which the walk also lists
        if (!derivedFace(comp))
          for (const [port, cfg] of Object.entries(comp.inputs || {}))
            if (cfg.midi)
              out.push({compID: id, port, midi: cfg.midi,
                controlId: cfg.midi.id,
                label: `${name.join(' ▸ ')} ▸ ${port}`})
      return out
    },


    // Distinct controls: detected this session ∪ referenced by a mapping
    controls() {
      this.rev                                       // reactive dep
      const modes = {}
      const ids   = new Set()
      if (this.midiHandler)
        for (const [id, mode] of this.midiHandler.detected) {
          ids.add(id)
          modes[id] = mode
        }
      for (const t of this.targets) {
        ids.add(t.controlId)
        modes[t.controlId] ??= t.midi.mode
      }
      return [...ids].map(id => {
        const c = parseControl(id)
        c.mode = modes[id]
        c.dev  = this.midiHandler?.names.get(c.device) ?? c.device
        return c
      }).sort((a, b) => a.cc - b.cc || a.channel - b.channel ||
        a.dev.localeCompare(b.dev))
    },


    multiDevice() {return new Set(this.controls.map(c => c.device)).size > 1},


    controlIndex() {
      const m = {}
      this.controls.forEach((c, i) => m[c.id] = i)
      return m
    },


    // Targets ordered by their control's position, so wires stay grouped
    sortedTargets() {
      return [...this.targets].sort((a, b) =>
        (this.controlIndex[a.controlId] ?? 1e9) -
        (this.controlIndex[b.controlId] ?? 1e9) ||
        a.compID.localeCompare(b.compID) || a.port.localeCompare(b.port))
    },


    wires() {
      const out = []
      this.sortedTargets.forEach((t, ti) => {
        const ci = this.controlIndex[t.controlId]
        if (ci == undefined) return
        out.push({key: t.compID + '.' + t.port,
          x1: LW, y1: ci * ROWH + ROWH / 2,
          x2: LW + GAP, y2: ti * ROWH + ROWH / 2})
      })
      return out
    },


    dragWire() {
      const d = this.drag
      if (!d) return null
      let x1, y1
      if (d.side == 'control') {
        x1 = LW
        y1 = (this.controlIndex[d.control.id] ?? 0) * ROWH + ROWH / 2
      } else {
        const i = this.sortedTargets.findIndex(t =>
          t.compID == d.target.compID && t.port == d.target.port)
        x1 = LW + GAP
        y1 = i * ROWH + ROWH / 2
      }
      return {x1, y1, x2: this.cursor.x, y2: this.cursor.y}
    },


    hoverPorts() {
      return this.treeComps.find(c => c.id == this.hoverComp)?.ports || []
    },


    // Component -> mappable control ports (knob/number), with current mapping
    treeComps() {
      const out = []
      for (const {id, comp, name} of this.flatComps) {
        const seen  = new Set()
        const ports = []
        for (const u of comp.ui || [])
          if (u.input && (u.ui == 'knob' || u.ui == 'number') &&
              !seen.has(u.input)) {
            seen.add(u.input)
            ports.push({port: u.input, label: u.label || u.input,
              midi: comp.inputs?.[u.input]?.midi})
          }
        if (ports.length) out.push({id, name: name.join(' ▸ '), ports})
      }
      return out.sort((a, b) => a.name.localeCompare(b.name))
    },
  },


  methods: {
    // Name one instance.  The id is the identity -- unique, and what a rename
    // sets (see renameCommands) -- while a class component's `name` is its
    // type's display name, the same on every instance of it.  A name that says
    // more than the id (a compound's own, or a library entry's) rides along.
    compLabel(id, comp) {
      const name = comp.name
      const same = !name || name == id || name == this.typeNames[comp.type]
      return same ? id : `${id} (${name})`
    },


    open() {
      const mh = this.midiHandler
      if (mh) mh.on('control', this.onControl)
      this.$refs.dialog.open().then(() => {
        if (mh) mh.off('control', this.onControl)
        clearTimeout(this._flash)
        this.activeId = null
        this.drag = null
        this.closeMenu()
      })
    },


    onControl(id, mode, data1, data2) {
      this.values[id] = data2
      this.activeId   = id            // flash the row, clearing when it stops
      this.rev++
      clearTimeout(this._flash)
      this._flash = setTimeout(() => this.activeId = null, 250)
    },


    // 0-1 value: the mapping's accumulated value (correct per mode) if mapped;
    // else the raw byte for absolute controls (relative have no position)
    value(id) {
      const m = this.midiHandler?.mapped.get(id)
      if (m) for (const mapping of m.values()) return mapping.value
      const raw = this.values[id]
      if (raw == undefined) return 0
      return this.midiHandler?.detected.get(id) == 'abs' ? raw / 127 : 0
    },


    valTitle(id) {return Math.round(this.value(id) * 100) + '%'},
    ccOf(id)   {return parseControl(id).cc},
    controlLabel(c) {return `CC ${c.cc} · Ch ${c.channel + 1}`},


    // --- editing (all via undoable set-value on config.midi) ---
    setMidi(control, compID, port) {
      const cur = this.comps[compID]?.inputs?.[port]?.midi
      if (cur?.id == control.id) return              // already on this control
      const end = {id: control.id, mode: control.mode, sens: cur?.sens ?? 0.0025}
      this.$root.command('set-value', {id: compID, port, key: 'midi',
        start: cur, end})
    },


    clearMidi(t) {
      if (!t.midi) return
      this.$root.command('set-value', {id: t.compID, port: t.port, key: 'midi',
        start: t.midi, end: undefined})
    },


    // --- wiring drag ---
    startDrag(side, ref, e) {
      e.preventDefault()
      e.stopPropagation()
      this.$refs.matrix.setPointerCapture(e.pointerId)
      this.drag = side == 'control' ? {side, control: ref} : {side, target: ref}
      this.updateCursor(e)
    },


    onMove(e) {if (this.drag) this.updateCursor(e)},


    onUp(e) {
      if (!this.drag) return
      const d = this.drag
      this.drag = null
      const hit = this.hitRow(e)

      if (d.side == 'control') {
        const t = hit?.side == 'target' ? this.sortedTargets[hit.index] : null
        if (t) this.setMidi(d.control, t.compID, t.port)

      } else {
        const c = hit?.side == 'control' ? this.controls[hit.index] : null
        if (c) this.setMidi(c, d.target.compID, d.target.port)
        else this.clearMidi(d.target)                // dropped off -> unmap
      }
    },


    updateCursor(e) {
      const r = this.$refs.matrix.getBoundingClientRect()
      this.cursor = {x: e.clientX - r.left, y: e.clientY - r.top}
    },


    hitRow(e) {
      const r = this.$refs.matrix.getBoundingClientRect()
      const x = e.clientX - r.left
      const i = Math.floor((e.clientY - r.top) / ROWH)
      if (x < LW)
        return i < this.controls.length ? {side: 'control', index: i} : null
      if (LW + GAP <= x)
        return i < this.sortedTargets.length ? {side: 'target', index: i} : null
      return null
    },


    // --- click-positioned menu (create / move a mapping to a chosen port) ---
    openMenu(mode, control, target, e) {
      e.stopPropagation()
      const menu = mode == 'create'
        ? {mode, control, title: `Map ${this.controlLabel(control)} to…`}
        : {mode, target, title: `Move ${target.label} to…`}
      menu.x    = e.clientX
      menu.y    = e.clientY
      menu.flip = false
      this.menu = menu
      this.hoverComp = null

      this.$nextTick(() => {
        document.addEventListener('pointerdown', this.onMenuOutside, true)
        const el = this.$refs.menu
        if (!el) return
        const r = el.getBoundingClientRect()
        let x = Math.max(0, Math.min(menu.x, window.innerWidth  - r.width))
        let y = Math.max(0, Math.min(menu.y, window.innerHeight - r.height))
        // Open submenus leftward if there's no room on the right
        this.menu = {...menu, x, y, flip: x + r.width + 160 > window.innerWidth}
      })
    },


    hoverSub(id, e) {
      this.hoverComp = id
      const r = e.currentTarget.getBoundingClientRect()
      this.subPos = {x: this.menu.flip ? r.left : r.right, y: r.top - 5}

      // Lift it back into view: anchored at the hovered row, a long port list
      // runs off the bottom (the root menu clamps the same way, see openMenu)
      this.$nextTick(() => {
        const el = this.$refs.submenu
        if (!el) return
        const h = el.getBoundingClientRect().height
        const y = Math.max(0, Math.min(this.subPos.y, window.innerHeight - h))
        if (y != this.subPos.y) this.subPos = {...this.subPos, y}
      })
    },


    closeMenu() {
      this.menu = null
      this.hoverComp = null
      document.removeEventListener('pointerdown', this.onMenuOutside, true)
    },


    onMenuOutside(e) {
      const m = this.$refs.menu
      const s = this.$refs.submenu
      if ((m && m.contains(e.target)) || (s && s.contains(e.target))) return
      this.closeMenu()
    },


    pick(compID, port) {
      const m = this.menu
      if (m.mode == 'create') this.setMidi(m.control, compID, port)
      else {                                         // move: keep control, change port
        const control = {id: m.target.controlId, mode: m.target.midi.mode}
        this.$root.command('begin-block', 'move MIDI mapping')
        this.clearMidi(m.target)
        this.setMidi(control, compID, port)
        this.$root.command('end-block')
      }
      this.closeMenu()
    },
  },
}
</script>


<template lang="pug">
Dialog(ref="dialog", icon="sliders", title="MIDI Mappings")
  .midi-map
    p.mm-empty(v-if="!controls.length && !targets.length")
      | Move a MIDI control, or Alt-click a knob, to create a mapping.

    .mm-cols(v-else, ref="matrix", @pointermove="onMove", @pointerup="onUp",
      @pointercancel="onUp")
      .mm-col.mm-left
        .mm-row(v-for="c in controls", :key="c.id", :title="c.dev",
          :class="{active: c.id == activeId}")
          span.mm-name {{multiDevice ? c.dev + ' · ' : ''}}CC {{c.cc}} · Ch {{c.channel + 1}}
          .mm-vbar(:title="valTitle(c.id)")
            .mm-vfill(:style="{width: value(c.id) * 100 + '%'}")
          button.mm-add(@click="openMenu('create', c, null, $event)",
            title="Map this control to a knob…") +
          .mm-dot.r(@pointerdown="startDrag('control', c, $event)")

      .mm-gap

      .mm-col.mm-right
        .mm-row(v-for="t in sortedTargets",
          :key="t.compID + '.' + t.port")
          .mm-dot.l(@pointerdown="startDrag('target', t, $event)")
          span.mm-cc CC {{ccOf(t.controlId)}}
          span.mm-name(:title="t.label", @click="openMenu('move', null, t, $event)")
            | {{t.label}}
          button.mm-x(@click="clearMidi(t)", title="Unmap")
            .fa.fa-trash-o

      svg.mm-wires
        line(v-for="w in wires", :key="w.key",
          :x1="w.x1", :y1="w.y1", :x2="w.x2", :y2="w.y2")
        line.drag(v-if="dragWire", :x1="dragWire.x1", :y1="dragWire.y1",
          :x2="dragWire.x2", :y2="dragWire.y2")

  .mm-menu(v-if="menu", ref="menu",
    :style="{left: menu.x + 'px', top: menu.y + 'px'}")
    .mm-menu-title {{menu.title}}
    .mm-menu-item(v-for="c in treeComps", :key="c.id",
      @pointerenter="hoverSub(c.id, $event)", @click="hoverSub(c.id, $event)")
      label {{c.name}}
      span.mm-arrow ▸

  .mm-submenu(v-if="menu && hoverComp", ref="submenu",
    :class="{flip: menu.flip}",
    :style="{left: subPos.x + 'px', top: subPos.y + 'px'}")
    .mm-menu-item(v-for="p in hoverPorts", :key="p.port",
      :class="{mapped: p.midi}", @click.stop="pick(hoverComp, p.port)")
      label {{p.label}}
      span.mm-tag(v-if="p.midi") CC{{ccOf(p.midi.id)}}
</template>


<style lang="stylus">
.midi-map
  min-width 540px

  .mm-empty
    color #999
    font-size 13px
    text-align center
    padding 24px 0

  .mm-cols
    position relative
    display flex
    touch-action none
    user-select none

    .mm-col
      width 230px

    .mm-gap
      width 80px

    .mm-row
      position relative
      box-sizing border-box
      display flex
      align-items center
      height 28px
      padding 0 6px
      gap 4px
      font-size 11px
      color #ddd
      border-bottom 1px solid #333

      &.active
        background rgba(#4a9eff, 0.18)

      .mm-name
        flex 1
        white-space nowrap
        overflow hidden
        text-overflow ellipsis

      .mm-cc
        font-size 9px
        color #7a9ac9

      .mm-vbar
        flex none
        width 40px
        height 6px
        border-radius 3px
        background #333
        overflow hidden

        .mm-vfill
          height 100%
          background #4ade80

      .mm-dot
        position absolute
        top 50%
        width 10px
        height 10px
        margin-top -5px
        border-radius 50%
        background #4a9eff
        border 2px solid #1a1a1a
        cursor crosshair

        &.r
          right -5px
        &.l
          left -5px

      button
        display flex
        align-items center
        font-size 11px
        line-height 1
        padding 2px 5px
        color #ccc
        background #333
        border 1px solid #555
        border-radius 3px
        cursor pointer

        &:hover
          background #444

    .mm-right .mm-name
      cursor pointer

      &:hover
        color #fff
        text-decoration underline

    .mm-wires
      position absolute
      top 0
      left 0
      width 100%
      height 100%
      pointer-events none
      overflow visible

      line
        stroke #4a9eff
        stroke-width 1.5

      line.drag
        stroke #fff
        stroke-dasharray 4 4

.mm-menu, .mm-submenu
  position fixed
  z-index 20
  min-width 150px
  max-height 60vh
  overflow-y auto
  padding 4px 0
  color #ccc
  background #2d2d2d
  border 1px solid #444
  border-radius 4px
  box-shadow 0 4px 12px rgba(0, 0, 0, 0.5)

  .mm-menu-title
    padding 4px 10px
    font-size 11px
    text-transform uppercase
    color #5ccacb

  .mm-menu-item
    position relative
    display flex
    align-items center
    justify-content space-between
    gap 12px
    padding 5px 10px
    font-size 12px
    cursor pointer

    &:hover
      color #fff
      background #4a6a8a

    &.mapped
      color #999

    .mm-arrow
      color #888

    .mm-tag
      font-size 9px
      color #7a9ac9

.mm-submenu.flip
  transform translateX(-100%)
</style>
