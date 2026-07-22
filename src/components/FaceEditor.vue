<script>
import GridComponent from './GridComponent.vue'
import GridPortMap   from './GridPortMap.js'
import Input         from './Input.vue'
import {faceElement} from '../engine/Compound.js'


// Owns editing of a compound's external face -- like Grid.vue owns the graph.
// It renders the face, handles select/move/resize at the container level (the
// elements are dumb renderers marked with data-face-index), and emits one
// `edit` (patch/inverse) per change.  The parent dispatches it to the compound.
export default {
  name:       'FaceEditor',
  components: {GridComponent, Input},
  emits:      ['edit', 'rename-port', 'msg'],


  // Face elements render inert; this panel owns their pointer interaction.
  provide() {
    return {portMap: new GridPortMap, onFace: true, faceState: this.faceState}
  },


  props: {compound: {type: Object, default: null}},


  data() {
    return {
      faceState:  {selected: new Set()},   // reactive; injected so elements draw
      band:       null,          // rubber-band rect {left, top, width, height} (px)
      zoom:       1,
      faceHeight: +localStorage.getItem('faceHeight') || 240,
      FACE_GRID:  85,            // must match the main grid's gridSize (GridPanZoom)
      resetKey:   0,             // bumped to re-sync the name field after a reject
    }
  },


  computed: {
    // Single selection drives the inspector; multi-selection just moves as a group
    sel() {
      const s = this.faceState.selected
      return s.size == 1 ? [...s][0] : null
    },
    selEl() {return this.sel != null && this.compound ? this.compound.ui[this.sel] : null},
    baseW() {return (this.compound?.width  || 2) * this.FACE_GRID},
    baseH() {return (this.compound?.height || 2) * this.FACE_GRID},

    isPort()   {return this.selEl?.ui == 'port' || this.selEl?.ui == 'group'},
    // Read output first, matching `out` below, so a port/group's direction and
    // displayed name never disagree.
    portName() {const e = this.selEl; return e ? (e.output ?? e.input ?? '') : ''},
    compoundName() {return this.compound?.name ?? ''},


    bandStyle() {
      const b = this.band
      return b && {position: 'fixed', left: `${b.left}px`, top: `${b.top}px`,
        width: `${b.width}px`, height: `${b.height}px`}
    },


    srcLabel() {
      const el = this.selEl
      if (!el) return ''
      if (el.ref) return `${el.ref.id}.${el.ref.port}`
      return el.input ?? el.output ?? el.state ?? ''
    },
  },


  mounted() {
    document.addEventListener('pointerdown', this.onDocDown, true)
    document.addEventListener('keydown', this.onKeyDown, true)
  },
  beforeUnmount() {
    document.removeEventListener('pointerdown', this.onDocDown, true)
    document.removeEventListener('keydown', this.onKeyDown, true)
  },


  methods: {
    // Deselect when pressing outside the face editor entirely (its own presses
    // are handled by onDown)
    onDocDown(e) {
      if (this.faceState.selected.size && !this.$el.contains(e.target))
        this.faceState.selected = new Set()
    },


    // Delete selected face elements.  Capture phase + stopPropagation so the
    // grid's own Delete handler doesn't also fire when the face has a selection.
    onKeyDown(e) {
      if (e.key != 'Delete' && e.key != 'Backspace') return
      if (document.activeElement?.tagName == 'INPUT') return
      if (!this.faceState.selected.size) return   // let the grid handle its own
      e.preventDefault()
      e.stopPropagation()
      this.removeSelected()
    },


    // Face-space box for a [data-face-index] element (px, unscaled)
    faceBox(el) {
      const cr = el.closest('.component-ui').getBoundingClientRect()
      const r  = el.getBoundingClientRect()
      const z  = this.zoom
      return {l: (r.left - cr.left) / z, t: (r.top - cr.top) / z,
        w: r.width / z, h: r.height / z}
    },


    // --- select / move / resize / rubber-band (container-driven, like Grid) ---
    onDown(e) {
      if (e.button != 0) return
      const div = e.target.closest?.('[data-face-index]')

      if (!div) {                          // empty: start a rubber-band select
        if (!e.shiftKey) this.faceState.selected = new Set()
        this._band = {x0: e.clientX, y0: e.clientY, base: new Set(this.faceState.selected)}
        e.currentTarget.setPointerCapture(e.pointerId)
        return
      }

      const index = +div.dataset.faceIndex

      if (e.shiftKey) {                     // toggle membership, no move
        const s = new Set(this.faceState.selected)
        s.has(index) ? s.delete(index) : s.add(index)
        this.faceState.selected = s
        return
      }

      if (!this.faceState.selected.has(index))   // plain press on an unselected
        this.faceState.selected = new Set([index])

      // Prepare a move (or resize) of every selected element from its start box
      const resize = !!e.target.closest('.resize-grip')
      const items  = [...this.faceState.selected].map(i => ({index: i,
        orig: {...this.compound.ui[i]},
        start: this.faceBox(this.$el.querySelector(`[data-face-index="${i}"]`))}))
      this._drag = {x0: e.clientX, y0: e.clientY, moved: false, resize, items}
      e.currentTarget.setPointerCapture(e.pointerId)
    },


    onMove(e) {
      const z = this.zoom

      if (this._band) {                    // update the rubber-band selection
        const b = this._band
        const box = {left: Math.min(b.x0, e.clientX), top: Math.min(b.y0, e.clientY),
          right: Math.max(b.x0, e.clientX), bottom: Math.max(b.y0, e.clientY)}
        this.band = {left: box.left, top: box.top,
          width: box.right - box.left, height: box.bottom - box.top}
        const sel = new Set(b.base)
        for (const el of this.$el.querySelectorAll('[data-face-index]')) {
          const r = el.getBoundingClientRect()
          if (!(r.right < box.left || box.right < r.left ||
                r.bottom < box.top || box.bottom < r.top))
            sel.add(+el.dataset.faceIndex)
        }
        this.faceState.selected = sel
        return
      }

      const d = this._drag
      if (!d) return
      if (3 < Math.abs(e.clientX - d.x0) || 3 < Math.abs(e.clientY - d.y0))
        d.moved = true
      const dx = (e.clientX - d.x0) / z
      const dy = (e.clientY - d.y0) / z

      // Write canonical px {l, t, w, h} (clear r/b so anchors can't derive size)
      for (const it of d.items) {
        const ui = this.compound.ui[it.index], s = it.start
        if (d.resize)
          Object.assign(ui, {units: 'px', l: Math.round(s.l), t: Math.round(s.t),
            w: Math.max(6, Math.round(s.w + dx)), h: Math.max(6, Math.round(s.h + dy)),
            r: undefined, b: undefined})
        else
          Object.assign(ui, {units: 'px', w: Math.round(s.w), h: Math.round(s.h),
            l: Math.round(s.l + dx), t: Math.round(s.t + dy),
            r: undefined, b: undefined})
      }
    },


    onUp(e) {
      try {e.currentTarget.releasePointerCapture(e.pointerId)} catch (_) {}
      if (this._band) {this._band = null; this.band = null; return}
      const d = this._drag
      if (!d) return
      this._drag = null
      if (d.moved) this.emitGeom(d.items)
    },


    // One edit for every moved element's full canonical geometry (one undo step)
    emitGeom(items) {
      const keys = ['units', 'l', 'r', 't', 'b', 'w', 'h']
      const patch = [], inverse = []
      for (const it of items) {
        const ui = this.compound.ui[it.index]
        for (const k of keys) {
          patch.push(['set', ['ui', it.index, k], ui[k]])
          inverse.push(['set', ['ui', it.index, k], it.orig[k]])
        }
      }
      this.$emit('edit', {patch, inverse,
        desc: items.length > 1 ? 'move elements' : 'move element'})
    },


    // Inspector: set one or more props of the selected element
    setProp(props) {
      const index = this.sel, el = this.selEl
      if (!el) return
      const patch = [], inverse = []
      for (const [k, v] of Object.entries(props)) {
        patch.push(['set', ['ui', index, k], v])
        inverse.push(['set', ['ui', index, k], el[k]])
      }
      this.$emit('edit', {patch, inverse, desc: 'set props'})
    },


    // Rename a port's external name (parent handles the config edit + checks)
    renamePort(newName) {
      if (!this.isPort) return
      this.resetKey++            // re-sync the field whether it's accepted or not
      this.$emit('rename-port', {index: this.sel, out: !!this.selEl.output,
        oldName: this.portName, newName, group: this.selEl.ui == 'group'})
    },


    // Name the compound itself (its display name)
    setCompoundName(name) {
      name = String(name ?? '').trim()
      if (!name || name == this.compound.name) return
      this.$emit('edit', {patch: [['set', ['name'], name]],
        inverse: [['set', ['name'], this.compound.name]], desc: 'name compound'})
    },


    // Remove all selected face elements (and any external ports they declared:
    // a port removes its own, a group its members).  ui entries are deleted
    // high-index-first so earlier indices stay valid; inverse is built as the
    // exact reverse so undo restores them.
    removeSelected() {
      const c = this.compound
      if (!c || !this.faceState.selected.size) return
      const clone = o => o == null ? undefined : JSON.parse(JSON.stringify(o))
      const patch = [], inverse = []
      const add = (op, inv) => {patch.push(op); inverse.unshift(inv)}

      for (const index of [...this.faceState.selected].sort((a, b) => b - a)) {
        const el = c.ui[index]
        if (!el) continue
        if (el.ui == 'port' || el.ui == 'group') {
          const names = el.ui == 'group' ? (el.ports || []) : [el.output ?? el.input]
          for (const name of names) {
            // Members can live in either map; delete from wherever it actually is
            const dir = c.outputs?.[name] != null ? 'outputs'
              : c.inputs?.[name] != null ? 'inputs' : null
            if (dir) add(['del', [dir, name]], ['set', [dir, name], clone(c[dir][name])])
          }
        }
        add(['del', ['ui', index]], ['ins', ['ui', index], clone(el)])
      }
      this.faceState.selected = new Set()
      this.$emit('edit', {patch, inverse, desc: 'remove elements'})
    },


    // Every inner (id, port) already exposed on the face (single refs + group
    // member refs), so the same element can't be added twice -- adding a
    // duplicate would share member ports, and deleting one would orphan both.
    faceSources() {
      const set = new Set()
      for (const u of this.compound?.ui || []) {
        if (u.ref) set.add(`${u.ref.id}.${u.ref.port}`)
        if (u.refs) for (const r of Object.values(u.refs)) set.add(`${r.id}.${r.port}`)
      }
      return set
    },


    // Add: a subgraph element dragged onto the face (HTML5 DnD across panes)
    onDrop(e) {
      e.preventDefault()
      const raw = e.dataTransfer?.getData('application/x-face-el')
      const compUI = this.$el.querySelector('.component-ui')
      if (!raw || !this.compound || !compUI) return
      const el = JSON.parse(raw)

      const have = this.faceSources()
      const srcs = el.kind == 'group'
        ? (el.ui.ports || []).map(m => `${el.id}.${m}`) : [`${el.id}.${el.port}`]
      if (srcs.some(s => have.has(s)))
        return this.$emit('msg', 'That element is already on the face')

      const cr = compUI.getBoundingClientRect()
      const z  = this.zoom
      el.w = Math.round((el.w || 60) / z)   // match the source's on-screen size
      el.h = Math.round((el.h || 40) / z)
      this.$emit('edit', faceElement(this.compound,
        el, {x: Math.max(0, Math.round((e.clientX - cr.left) / z)),
          y: Math.max(0, Math.round((e.clientY - cr.top) / z))}))
    },


    // Ctrl-wheel zooms the face (and blocks the browser's page zoom)
    onWheel(e) {
      if (!e.ctrlKey) return
      e.preventDefault()
      this.zoom = Math.max(0.3, Math.min(4, this.zoom * (e.deltaY < 0 ? 1.1 : 0.9)))
    },


    // Drag the divider to resize the face panel height
    onDivDown(e) {
      e.currentTarget.setPointerCapture(e.pointerId)
      this._div = {y0: e.clientY, h0: this.faceHeight}
    },
    onDivMove(e) {
      if (this._div)
        this.faceHeight = Math.max(80, Math.min(700, this._div.h0 + (this._div.y0 - e.clientY)))
    },
    onDivUp(e) {
      if (!this._div) return
      this._div = null
      try {e.currentTarget.releasePointerCapture(e.pointerId)} catch (_) {}
      localStorage.setItem('faceHeight', this.faceHeight)
    },


    // Resize the compound's own face (its grid width/height) via its grip
    onFaceResize() {
      const el = this.$el.querySelector('.sp-face .grid-component')
      if (!el || !this.compound) return
      this._fr = {rect: el.getBoundingClientRect(),
        w0: this.compound.width, h0: this.compound.height}
      document.addEventListener('pointermove', this.onFaceResizeMove)
      document.addEventListener('pointerup',   this.onFaceResizeUp)
    },
    onFaceResizeMove(e) {
      if (!this._fr) return
      const gs = this.FACE_GRID * this.zoom
      this.compound.width  = Math.max(1, Math.round((e.clientX - this._fr.rect.left) / gs))
      this.compound.height = Math.max(1, Math.round((e.clientY - this._fr.rect.top)  / gs))
    },
    onFaceResizeUp() {
      const fr = this._fr
      this._fr = null
      document.removeEventListener('pointermove', this.onFaceResizeMove)
      document.removeEventListener('pointerup',   this.onFaceResizeUp)
      if (fr) this.$emit('edit', {
        patch:   [['set', ['width'], this.compound.width],
          ['set', ['height'], this.compound.height]],
        inverse: [['set', ['width'], fr.w0], ['set', ['height'], fr.h0]],
        desc: 'resize face'})
    },
  },
}
</script>


<template lang="pug">
.face-editor(@wheel="onWheel")
  .fe-divider(@pointerdown="onDivDown", @pointermove="onDivMove", @pointerup="onDivUp")

  .fe-inspect
    .fe-row
      span.fe-label Name
      Input.fe-name(:modelValue="compoundName", @change="setCompoundName")

  .fe-inspect(v-if="selEl")
    .fe-row
      span.fe-label Type
      span.fe-value {{selEl.ui}}
    .fe-row
      span.fe-label Source
      span.fe-value {{srcLabel}}
    .fe-row(v-if="isPort")
      span.fe-label Name
      Input.fe-name(:key="`pn:${resetKey}`", :modelValue="portName",
        @change="renamePort")
    .fe-row
      span.fe-label Left
      Input.fe-num(:modelValue="selEl.l", format="int", @change="setProp({l: $event})")
    .fe-row
      span.fe-label Top
      Input.fe-num(:modelValue="selEl.t", format="int", @change="setProp({t: $event})")
    .fe-row
      span.fe-label Width
      Input.fe-num(:modelValue="selEl.w", format="int", @change="setProp({w: $event})")
    .fe-row
      span.fe-label Height
      Input.fe-num(:modelValue="selEl.h", format="int", @change="setProp({h: $event})")
    .fe-row
      span.fe-label Label
      Input.fe-name(:modelValue="selEl.label", @change="setProp({label: $event})")
    .fe-row
      button.fe-remove(@click="removeSelected") Remove

  .sp-face(:style="{height: `${faceHeight}px`}")
    .sp-face-label Face
    .sp-scroll(@pointerdown="onDown", @pointermove="onMove", @pointerup="onUp",
      @pointercancel="onUp", @dragstart.prevent="",
      @dragover.prevent="", @drop="onDrop")
      .sp-sizer(:style="{width: `${baseW * zoom}px`, height: `${baseH * zoom}px`}")
        GridComponent(:comp="compound", :gridSize="FACE_GRID", :noMenu="true",
          :style="{transform: `scale(${zoom})`, transformOrigin: 'top left'}",
          @start-resize="onFaceResize")

  .fe-band(v-if="band", :style="bandStyle")
</template>


<style lang="stylus">
.fe-band
  position fixed
  z-index 200
  pointer-events none
  border 1px solid #4a9eff
  background rgba(#4a9eff, 0.15)

.face-editor
  flex-shrink 0
  display flex
  flex-direction column

  .fe-divider
    height 6px
    flex-shrink 0
    cursor ns-resize
    background #2a2a2a
    border-top 1px solid #3a3a3a

    &:hover
      background #4a9eff

  .fe-inspect
    padding 8px 10px
    border-bottom 1px solid #2a2a2a

    .fe-row
      display flex
      align-items center
      gap 8px
      margin-bottom 4px

      .fe-label
        width 44px
        font-size 8pt
        color #888
        text-transform uppercase

      .fe-value
        font-size 10pt
        color #ddd

      .fe-name, .fe-num
        flex 1
        text-align left
        color #ddd
        background #000
        border 1px solid #3a3a3a
        border-radius 3px

      .fe-remove
        flex 1
        padding 3px
        color #eee
        background #611
        border 1px solid #a33
        border-radius 3px
        cursor pointer

        &:hover
          background #833

  .sp-face
    flex-shrink 0
    display flex
    flex-direction column
    background #0d0d0d
    overflow hidden

    .sp-face-label
      font-size 8pt
      color #888
      padding 4px 10px 0
      text-transform uppercase

    .sp-scroll
      flex 1
      overflow auto
      padding 10px

      .sp-sizer
        position relative
</style>
