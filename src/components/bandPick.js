// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A left-drag over a grid of previews: a band, and every item it touches
// picked -- added to what was picked with Ctrl or Shift.  The same in the media
// browser and the banks dialog, over pickList and viewOrder.
//
// From EMPTY space only: a drag that starts on an item is that item's own (out
// onto a component, or to another place among the banks).  Previews only: a
// list's rows are picked by clicking.  The grid is `ref="grid"`, its items
// `.mg-item` in `pickable` order with any `.mg-folder` before them, and the
// template draws `.mg-band(v-if="band", :style="bandStyle")` inside it -- and
// takes `onBandDown` on what SCROLLS it, since the grid is only as tall as
// its rows and the empty space under them is the scroller's.
export default {
  // The band in the grid's own coordinates, so it stays put while it scrolls
  data() {return {band: null}},


  computed: {
    bandStyle() {
      const b = this.band
      return {left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`,
        height: `${b.h}px`}
    },
  },


  methods: {
    onBandDown(e) {
      if (this.list || e.button != 0 || e.target.closest('.mg-item')) return

      // ...nor on the scroller's own bar, which is for scrolling
      const box = e.currentTarget
      if (e.target == box && box.clientWidth <= e.offsetX) return
      e.preventDefault()

      const grid  = this.$refs.grid
      const at    = p => {
        const r = grid.getBoundingClientRect()
        return {x: p.clientX - r.left, y: p.clientY - r.top}
      }
      const from  = at(e)
      const keep  = e.ctrlKey || e.metaKey || e.shiftKey ? [...this.picks] : []
      const kept  = new Set(keep.map(x => this.pickKey(x)))

      const move = ev => {
        const to = at(ev)
        const b  = {x: Math.min(from.x, to.x), y: Math.min(from.y, to.y),
          w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y)}
        this.band = b

        const r     = grid.getBoundingClientRect()
        const tiles = grid.querySelectorAll('.mg-item:not(.mg-folder)')
        const hit   = this.pickable.filter((x, i) => {
          const t = tiles[i]?.getBoundingClientRect()
          return t && !kept.has(this.pickKey(x)) &&
            t.left - r.left < b.x + b.w && b.x < t.right - r.left &&
            t.top - r.top < b.y + b.h && b.y < t.bottom - r.top
        })

        this.picks = this.inPickOrder([...keep, ...hit])
        if (hit.length) this.focusKey = this.pickKey(hit[hit.length - 1])
        this.anchorKey ??= this.focusKey
      }

      const up = () => {
        removeEventListener('pointermove', move)
        removeEventListener('pointerup', up)
        this.band = null
      }

      addEventListener('pointermove', move)
      addEventListener('pointerup', up)
    },
  },
}
