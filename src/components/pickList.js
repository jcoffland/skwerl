// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Click selection over an ordered list: a plain click replaces it, Ctrl (Cmd)
// toggles one entry and Shift extends from the anchor.  Shared by the library
// panel and the gallery, which draw the same media tree two ways.
//
// An entry is held by its key -- what `pickKey` reads off it -- so a selection
// survives the list being rebuilt, while the entries themselves stay in view
// order, since that is the order a multi-item drop lands in.  A view supplies
// `pickKey(x)` and `pickable`, the list a Shift range runs over.
//
// `anchorKey` is where a range starts; `focusKey` is what was clicked last,
// which is what a preview follows.
export default {
  data() {return {picks: [], anchorKey: null, focusKey: null}},


  computed: {
    pickKeys() {return new Set(this.picks.map(x => this.pickKey(x)))},


    focused() {
      return this.picks.find(x => this.pickKey(x) == this.focusKey) ??
        this.picks[this.picks.length - 1] ?? null
    },
  },


  methods: {
    isPicked(x) {return this.pickKeys.has(this.pickKey(x))},


    pickOnly(x) {
      this.picks     = x != null ? [x] : []
      this.anchorKey = this.focusKey = x != null ? this.pickKey(x) : null
    },


    // `e` is the click that asked, or nothing where the pick is not one: an
    // arrow key, or a drag starting outside the selection
    pick(x, e = {}) {
      const key = this.pickKey(x)

      if (e.shiftKey && this.anchorKey != null) {
        const range = this.pickRange(this.anchorKey, key)
        if (range) this.picks = range
        this.focusKey = key

      } else if (e.ctrlKey || e.metaKey) {
        this.picks = this.isPicked(x)
          ? this.picks.filter(i => this.pickKey(i) != key)
          : this.inPickOrder([...this.picks, x])
        this.anchorKey = this.focusKey = key

      } else this.pickOnly(x)
    },


    // All of `list`, in view order, the focus kept where it is if it is one
    // of them -- a select-all
    pickAll(list) {
      if (!list.length) return
      const keys = new Set(list.map(x => this.pickKey(x)))
      this.picks     = this.inPickOrder(list)
      this.anchorKey = this.pickKey(list[0])
      if (!keys.has(this.focusKey)) this.focusKey = this.anchorKey
    },


    // Everything between two keys, or null once either has left the list -- a
    // range against something no longer shown is not one the click meant
    pickRange(from, to) {
      const list = this.pickable
      const a    = list.findIndex(x => this.pickKey(x) == from)
      const b    = list.findIndex(x => this.pickKey(x) == to)
      if (a < 0 || b < 0) return null

      return list.slice(Math.min(a, b), Math.max(a, b) + 1)
    },


    // Anything the list no longer holds sorts to the end, so a pick made in a
    // folder since closed is kept rather than dropped
    inPickOrder(picks) {
      const at = new Map(this.pickable.map((x, i) => [this.pickKey(x), i]))
      const of = x => at.get(this.pickKey(x)) ?? Infinity

      return picks.slice().sort((x, y) => of(x) - of(y))
    },


    // Whatever is left after `gone` -- the entries themselves, since a caller
    // that just acted on them is holding them
    dropPicks(gone) {
      const set = new Set(gone)

      this.picks = this.picks.filter(x => !set.has(x))
      if (!this.picks.length) this.anchorKey = this.focusKey = null
    },
  },
}
