// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import PopupMenu from './PopupMenu.vue'


// What can be done with what is picked, on a right-click and from the keyboard
// -- the same in the media browser and the banks dialog, over pickList.
//
// A host gives `menu`, the entries for what is picked now: `{name, label, act}`,
// and `key` where one does it, as the menu shows it ('F2', 'Delete',
// 'Ctrl-D').  That label IS the binding (see menuKey), so a shortcut and the
// entry it is shown on cannot drift apart.  `pickName(x)` is what the menu is
// headed with for one; `menuPick(x)`, where a right-click picks otherwise
// than alone (the browser saving aims at a slot).  The template draws
// `PopupMenu(ref="menu", :label="menuLabel", :menu="menu", @select="onMenu")`.
export default {
  components: {PopupMenu},


  computed: {
    menuLabel() {
      const n = this.picks.length
      return n < 2 ? this.pickName(this.picks[0]) : `${n} selected`
    },
  },


  methods: {
    // Right-clicking outside the selection replaces it, so what the menu
    // offers is always what is highlighted
    openMenu(e, x) {
      if (!this.isPicked(x)) (this.menuPick ?? this.pickOnly)(x)
      if (this.menu.length) this.$refs.menu.open(e)
    },


    onMenu(entry) {entry.act?.()},
    menuOpen()    {return !!this.$refs.menu?.isOpen()},


    // A key that does one of the entries does it, and is taken
    menuKey(e) {
      const entry = this.menu.find(m => m.key && !m.disabled && keyIs(m.key, e))
      if (!entry) return false

      e.preventDefault()
      e.stopPropagation()
      entry.act()
      return true
    },


    // A name asked for, the prompt holding the keyboard while it is up
    async prompt(opts) {
      this.busy = true
      try {return await this.$root.prompt(opts)}
      finally {this.busy = false}
    },
  },
}


// Whether `e` is the key a label names: Ctrl (Cmd) as written, and Delete
// taking Backspace too, as everywhere else that deletes
function keyIs(label, e) {
  const parts = label.split('-')
  const key   = parts.pop()
  if (parts.includes('Ctrl') != !!(e.ctrlKey || e.metaKey)) return false

  return key == 'Delete' ? e.key == 'Delete' || e.key == 'Backspace'
    : e.key.toLowerCase() == key.toLowerCase()
}
