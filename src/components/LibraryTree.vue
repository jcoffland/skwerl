<script>
import GridComponent from './GridComponent.vue'
import GridPortMap   from './GridPortMap.js'
import PopupMenu     from './PopupMenu.vue'
import libraries     from '../engine/Libraries.js'
import {GRID_SIZE}   from '../engine/Compound.js'


const transparentImg = new Image()
transparentImg.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///' +
  'yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'


// Browse the loaded component libraries: library over category over component,
// with a preview of the selection below.  Either the tree row or the preview
// can be dragged onto the grid; dropping there inserts a reference to the
// library component, not a copy of it.  Per-library actions (save, remove) are
// on the library row's context menu.
export default {
  name:       'LibraryTree',
  components: {GridComponent, PopupMenu},

  // The preview's inert GridComponent injects a portMap, so give it one
  provide() {return {portMap: new GridPortMap}},


  data() {
    return {
      sel:    null,           // {lib, name} of the previewed component
      closed: {},             // collapsed nodes, by lib and `lib/cat`
      height: +localStorage.getItem('libPreviewHeight') || 180,
      target: null,           // context menu subject: a library or a component
    }
  },


  computed: {
    // library -> category -> components
    tree() {
      return this.$root.libList.map(lib => {
        const cats = {}

        for (const comp of this.$root.libComps) {
          if (comp.ref.lib != lib.name) continue
          const cat = comp.cat ?? 'other'
          if (!cats[cat]) cats[cat] = []
          cats[cat].push(comp)
        }

        for (const list of Object.values(cats))
          list.sort((a, b) => a.ref.name.localeCompare(b.ref.name))

        return {
          ...lib,
          cats: Object.keys(cats).sort().map(cat => ({cat, comps: cats[cat]})),
        }
      })
    },


    selected() {
      return this.sel &&
        this.$root.libComps.find(c => c.ref.lib == this.sel.lib &&
          c.ref.name == this.sel.name)
    },


    menu() {
      const t = this.target
      if (!t) return []

      if (t.ref) {
        const items = [{name: 'edit', label: 'Edit'}]
        if (!this.readOnly(t.ref.lib))
          items.push({name: 'delete', label: 'Delete'})
        return items
      }

      const items = [{name: 'save-lib', label: 'Save Library…'}]
      if (!t.readOnly) items.push({name: 'remove-lib', label: 'Remove Library'})
      return items
    },


    menuLabel() {
      return this.target && (this.target.ref?.name ?? this.target.name)
    },
  },


  methods: {
    isSelected(comp) {
      return this.sel?.lib == comp.ref.lib && this.sel?.name == comp.ref.name
    },


    readOnly(lib) {
      return !!this.$root.libList.find(l => l.name == lib)?.readOnly
    },


    select(comp)  {this.sel = {...comp.ref}},
    toggle(key)   {this.closed[key] = !this.closed[key]},
    message(msg)  {this.$root.message(msg)},
    refresh()     {this.$root.refreshLibs()},


    onDragStart(e, comp) {
      this.select(comp)
      this.$root.onPaletteStart(comp)
      e.dataTransfer.setDragImage(transparentImg, 0, 0)
      e.dataTransfer.setData('comp', comp.type)
      e.dataTransfer.effectAllowed = 'move'
    },


    onDragEnd(e) {this.$root.onPaletteEnd(e)},


    openMenu(e, target) {
      this.target = target
      if (target.ref) this.select(target)
      this.$refs.menu.open(e)
    },


    onMenu(item) {
      const t = this.target
      if (!t) return

      switch (item.name) {
      case 'edit':       this.$root.editLibComponent(t);  break
      case 'delete':     this.delComponent(t);            break
      case 'save-lib':   this.saveLib(t.name);            break
      case 'remove-lib': this.removeLib(t.name);          break
      }
    },


    delComponent(comp) {
      if (!confirm(`Delete "${comp.ref.name}" from ${comp.ref.lib}?`)) return

      libraries.delComponent(comp.ref.lib, comp.ref.name)
      if (this.isSelected(comp)) this.sel = null
      this.refresh()
      this.message(`Deleted ${comp.ref.name}`)
    },


    // --- Library files -------------------------------------------------------
    newLib() {
      const name = (prompt('New library name') ?? '').trim()
      if (!name) return

      try {
        libraries.create(name)
      } catch (e) {return this.message(e.message)}

      this.refresh()
      this.message(`Created library ${name}`)
    },


    openLib() {
      const input  = document.createElement('input')
      input.type   = 'file'
      input.accept = '.skwerl-lib'

      input.onchange = e => {
        const file = e.target.files[0]
        if (!file) return

        const reader = new FileReader
        reader.onload = ev => {
          try {
            const lib = JSON.parse(ev.target.result)
            if (!lib.library || !lib.components)
              throw new Error('Not a component library')
            if (libraries.has(lib.library) &&
              !confirm(`Replace the loaded "${lib.library}" library?`)) return

            libraries.add(lib)
            libraries.store()
            this.refresh()
            this.message(`Opened library ${lib.library}`)

          } catch (err) {this.message(`Error loading library: ${err.message}`)}
        }
        reader.readAsText(file)
      }

      input.click()
    },


    saveLib(name) {
      this.$root.downloadFile(`${name}.skwerl-lib`,
        JSON.stringify(libraries.toJSON(name), null, 2) + '\n')
      this.message(`Saved ${name}.skwerl-lib`)
    },


    removeLib(name) {
      if (!confirm(`Remove the "${name}" library?`)) return

      libraries.remove(name)
      if (this.sel?.lib == name) this.sel = null
      this.refresh()
      this.message(`Removed library ${name}`)
    },


    // --- Preview sizing ------------------------------------------------------
    // Rendered at GRID_SIZE and scaled: px-positioned face elements don't
    // follow the grid size, so any other size splits the face from its body.
    gridSize() {return GRID_SIZE},


    previewStyle(comp) {
      const scale = Math.min(1, 110 / (comp.height * GRID_SIZE))
      return {width: `${comp.width * GRID_SIZE * scale}px`,
        height: `${comp.height * GRID_SIZE * scale}px`, '--scale': scale}
    },


    startResize(e) {
      this._startY = e.clientY
      this._startH = this.height
      document.addEventListener('pointermove', this.onResize)
      document.addEventListener('pointerup',   this.endResize)
    },


    onResize(e) {
      const dy = this._startY - e.clientY
      this.height = Math.max(60, Math.min(500, this._startH + dy))
    },


    endResize() {
      document.removeEventListener('pointermove', this.onResize)
      document.removeEventListener('pointerup',   this.endResize)
      localStorage.setItem('libPreviewHeight', this.height)
    },
  },
}
</script>


<template lang="pug">
.library-tree
  .lt-header
    span.lt-title Libraries
    .lt-actions
      .fa.fa-plus(title="New library", @click="newLib")
      .fa.fa-folder-open(title="Open library", @click="openLib")

  .lt-tree
    .lt-lib(v-for="lib in tree", :key="lib.name")
      .lt-row.lt-lib-name(@click="toggle(lib.name)",
        @contextmenu.prevent.stop="openMenu($event, lib)")
        span.lt-arrow {{closed[lib.name] ? '▸' : '▾'}}
        span {{lib.name}}
        span.lt-tag(v-if="lib.readOnly") built-in

      template(v-if="!closed[lib.name]")
        .lt-empty(v-if="!lib.cats.length") No components
        .lt-cat(v-for="c in lib.cats", :key="c.cat")
          .lt-row.lt-cat-name(@click="toggle(`${lib.name}/${c.cat}`)")
            span.lt-arrow {{closed[`${lib.name}/${c.cat}`] ? '▸' : '▾'}}
            span {{c.cat}}

          template(v-if="!closed[`${lib.name}/${c.cat}`]")
            .lt-row.lt-comp(v-for="comp in c.comps", :key="comp.ref.name",
              draggable="true", :class="{selected: isSelected(comp)}",
              @click="select(comp)", @dblclick="$root.editLibComponent(comp)",
              @contextmenu.prevent.stop="openMenu($event, comp)",
              @dragstart="onDragStart($event, comp)", @dragend="onDragEnd")
              | {{comp.ref.name}}

  .lt-divider(@pointerdown="startResize")

  .lt-preview(:style="{height: `${height}px`}")
    .lt-no-sel(v-if="!selected") Select a component
    .lt-preview-item(v-else, draggable="true", :style="previewStyle(selected)",
      @dragstart="onDragStart($event, selected)", @dragend="onDragEnd")
      GridComponent(:comp="selected", inert, noMenu, :positioned="false",
        :gridSize="gridSize()")

  PopupMenu(ref="menu", :label="menuLabel", :menu="menu", @select="onMenu")
</template>


<style lang="stylus">
.library-tree
  flex 1
  display flex
  flex-direction column
  min-height 0

  .lt-header
    display flex
    align-items center
    gap 4px
    padding 4px 6px
    border-bottom 1px solid #2a2a2a

    .lt-title
      flex 1
      font-size 8pt
      color #888
      text-transform uppercase

    .lt-actions
      display flex
      gap 6px
      color #888

      > .fa
        cursor pointer

        &:hover
          color #fff

        &[inert]
          opacity 0.3

  .lt-tree
    flex 1
    overflow auto
    padding 4px 0
    font-size 9pt

    .lt-empty
      color #666
      padding 2px 6px 2px 22px

    .lt-row
      display flex
      gap 4px
      padding 2px 6px

      .lt-arrow
        width 10px

    .lt-lib-name
      color #ddd
      cursor pointer

      .lt-tag
        font-size 7pt
        color #666
        align-self center

    .lt-cat-name
      padding-left 18px
      color #5ccacb
      text-transform capitalize
      cursor pointer

    .lt-comp
      padding-left 40px
      color #ccc
      cursor grab

      &:hover
        background #222
        color #fff

      &.selected
        background #2b4a6b
        color #fff

      &:active
        cursor grabbing

  .lt-divider
    height 5px
    flex-shrink 0
    cursor ns-resize
    background #2a2a2a

    &:hover
      background #4a9eff

  .lt-preview
    flex-shrink 0
    display flex
    align-items center
    justify-content center
    overflow auto
    padding 8px

    .lt-no-sel
      color #666
      font-size 9pt

    .lt-preview-item
      cursor grab

      .grid-component
        transform-origin top left
        scale var(--scale)
</style>
