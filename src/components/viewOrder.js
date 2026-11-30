// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// How a gallery orders and draws its items -- previews, or a list of rows --
// the same in the media browser and the banks dialog, with the bar that sets
// it (see ViewBar.vue) and the look (see mediaGrid.styl).
//
// A host gives `orders`, what its items can be ordered by -- `{key: {label,
// cmp}}`, the first the default -- and `viewKey`, where how it was last left
// is kept: that is how you browse, not anything about one place.  The grid
// is `ref="grid"`, its items `.mg-item`.
export const byName = (a, b) =>
  a.name.localeCompare(b.name, undefined, {numeric: true})


const kept = key => {
  try {return JSON.parse(localStorage.getItem(key)) || {}}
  catch (e) {return {}}
}


export default {
  data() {
    const {orders, viewKey} = this.$options
    const was = kept(viewKey)

    return {order: orders[was.by] ? was.by : Object.keys(orders)[0],
      desc: !!was.desc, list: was.view == 'list'}
  },


  computed: {orders() {return this.$options.orders}},


  watch: {
    order() {this.keepView()},
    desc()  {this.keepView()},
    list()  {this.keepView()},
  },


  methods: {
    keepView() {
      localStorage.setItem(this.$options.viewKey, JSON.stringify({
        by: this.order, desc: this.desc, view: this.list ? 'list' : 'grid'}))
    },


    // A copy of `items` in the order on show.  Ties go by name, so it is stable.
    ordered(items) {
      const cmp  = this.orders[this.order].cmp
      const sign = this.desc ? -1 : 1
      return [...items].sort((a, b) => sign * (cmp(a, b) || byName(a, b)))
    },


    // Items a row, for the arrow keys: up and down move by one
    columns() {
      const grid = this.$refs.grid
      const item = grid?.querySelector('.mg-item')
      if (this.list || !item) return 1
      return Math.max(1, Math.round(grid.clientWidth / item.offsetWidth))
    },
  },
}
