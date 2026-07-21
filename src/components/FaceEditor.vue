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
      faceState:  {sel: null},   // reactive; injected so elements show grip/outline
      zoom:       1,
      faceHeight: +localStorage.getItem('faceHeight') || 240,
      FACE_GRID:  85,            // must match the main grid's gridSize (GridPanZoom)
      resetKey:   0,             // bumped to re-sync the name field after a reject
    }
  },


  computed: {
    sel()   {return this.faceState.sel},
    selEl() {return this.sel != null && this.compound ? this.compound.ui[this.sel] : null},
    baseW() {return (this.compound?.width  || 2) * this.FACE_GRID},
    baseH() {return (this.compound?.height || 2) * this.FACE_GRID},

    isPort()   {return this.selEl?.ui == 'port' || this.selEl?.ui == 'group'},
    portName() {const e = this.selEl; return e ? (e.input ?? e.output ?? '') : ''},
    compoundName() {return this.compound?.name ?? ''},


    srcLabel() {
      const el = this.selEl
      if (!el) return ''
      if (el.ref) return `${el.ref.id}.${el.ref.port}`
      return el.input ?? el.output ?? el.state ?? ''
    },
  },


  mounted()      {document.addEventListener('pointerdown', this.onDocDown, true)},
  beforeUnmount() {document.removeEventListener('pointerdown', this.onDocDown, true)},


  methods: {
    // Deselect when pressing anywhere that isn't a face element or the inspector
    onDocDown(e) {
      if (this.sel == null) return
      const t = e.target
      if (t.closest?.('[data-face-index]') || t.closest?.('.fe-inspect')) return
      this.faceState.sel = null
    },


    // --- select / move / resize (container-driven, like Grid.vue) ---
    onDown(e) {
      if (e.button != 0) return
      const div = e.target.closest?.('[data-face-index]')
      if (!div) return this.faceState.sel = null   // empty click -> deselect
      const index = +div.dataset.faceIndex
      this.faceState.sel = index

      const compUI = div.closest('.component-ui')
      if (!compUI) return
      const cr = compUI.getBoundingClientRect()
      const r  = div.getBoundingClientRect()
      const z  = this.zoom
      // Read the element's current box in face space; we then write it back as
      // canonical px {l, t, w, h}, so anchors (r/b) can never derive the size.
      this._drag = {x0: e.clientX, y0: e.clientY, index, moved: false,
        resize: !!e.target.closest('.resize-grip'),
        start: {l: (r.left - cr.left) / z, t: (r.top - cr.top) / z,
          w: r.width / z, h: r.height / z},
        orig: {...this.compound.ui[index]}}
      e.currentTarget.setPointerCapture(e.pointerId)
    },


    onMove(e) {
      const d = this._drag
      if (!d) return
      if (3 < Math.abs(e.clientX - d.x0) || 3 < Math.abs(e.clientY - d.y0))
        d.moved = true
      const z  = this.zoom
      const dx = (e.clientX - d.x0) / z
      const dy = (e.clientY - d.y0) / z
      const s  = d.start
      const ui = this.compound.ui[d.index]

      if (d.resize)
        Object.assign(ui, {units: 'px', l: Math.round(s.l), t: Math.round(s.t),
          w: Math.max(6, Math.round(s.w + dx)), h: Math.max(6, Math.round(s.h + dy)),
          r: undefined, b: undefined})
      else
        Object.assign(ui, {units: 'px', w: Math.round(s.w), h: Math.round(s.h),
          l: Math.round(s.l + dx), t: Math.round(s.t + dy),
          r: undefined, b: undefined})
    },


    onUp(e) {
      const d = this._drag
      if (!d) return
      this._drag = null
      try {e.currentTarget.releasePointerCapture(e.pointerId)} catch (_) {}
      if (d.moved) this.emitGeom(d.index, d.orig)
    },


    // One edit for the element's full canonical geometry (see move/resize above)
    emitGeom(index, orig) {
      const ui   = this.compound.ui[index]
      const keys = ['units', 'l', 'r', 't', 'b', 'w', 'h']
      this.$emit('edit', {
        patch:   keys.map(k => ['set', ['ui', index, k], ui[k]]),
        inverse: keys.map(k => ['set', ['ui', index, k], orig[k]]),
        desc: 'move element',
      })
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


    // Remove the selected element from the face (and any external ports it
    // declared: a port removes its own, a group removes its members).
    remove() {
      const index = this.sel, el = this.selEl
      if (!el) return
      const clone   = o => JSON.parse(JSON.stringify(o))
      const patch   = [['del', ['ui', index]]]
      const inverse = [['ins', ['ui', index], clone(el)]]
      if (el.ui == 'port' || el.ui == 'group') {
        const dir   = el.output ? 'outputs' : 'inputs'
        const names = el.ui == 'group' ? el.ports : [el.output ?? el.input]
        for (const name of names) {
          patch.push(['del', [dir, name]])
          inverse.unshift(['set', [dir, name], clone(this.compound[dir][name])])
        }
      }
      this.faceState.sel = null
      this.$emit('edit', {patch, inverse, desc: 'remove element'})
    },


    // Add: a subgraph element dragged onto the face (HTML5 DnD across panes)
    onDrop(e) {
      e.preventDefault()
      const raw = e.dataTransfer?.getData('application/x-face-el')
      const compUI = this.$el.querySelector('.component-ui')
      if (!raw || !this.compound || !compUI) return
      const el = JSON.parse(raw)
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
      button.fe-remove(@click="remove") Remove

  .sp-face(:style="{height: `${faceHeight}px`}")
    .sp-face-label Face
    .sp-scroll(@pointerdown="onDown", @pointermove="onMove", @pointerup="onUp",
      @pointercancel="onUp", @dragstart.prevent="",
      @dragover.prevent="", @drop="onDrop")
      .sp-sizer(:style="{width: `${baseW * zoom}px`, height: `${baseH * zoom}px`}")
        GridComponent(:comp="compound", :gridSize="FACE_GRID", :noMenu="true",
          :style="{transform: `scale(${zoom})`, transformOrigin: 'top left'}",
          @start-resize="onFaceResize")
</template>


<style lang="stylus">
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
