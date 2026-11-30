// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {elData} from '../../components/uiElement.js'


// An editor's SETTINGS -- the snap, the lane on show, the scale it is lit by --
// kept on whichever component hosts it, one set per kind: `data.prefs.<kind>`,
// with `prefsKind` naming the set (see docs/Clip_Kinds.md).  A Lanes keeps the
// roll's snap apart from its own, where both were `data.snap` and the roll read
// the stack's `true` as a snap of one beat.
//
// Persisted with no undo entry: nothing about what is edited changed (see
// ui/editHost.hostSet).  `ui` is the element whose data bag the host keeps.
export default {
  computed: {
    prefs() {
      return elData(this.comp, this.ui)?.prefs?.[this.$options.prefsKind] ?? {}
    },
  },


  methods: {
    setPref(key, val, desc = 'set ' + key) {
      const kind = this.$options.prefsKind
      const all  = elData(this.comp, this.ui)?.prefs
      if (val === all?.[kind]?.[key]) return

      // A patch cannot set a key under a parent that is not there, so the
      // first setting writes the whole of what is missing (see engine/Patch.js)
      const [at, v] = !all ? [['data', 'prefs'], {[kind]: {[key]: val}}]
        : !all[kind] ? [['data', 'prefs', kind], {[key]: val}]
        : [['data', 'prefs', kind, key], val]

      this.hostSet([['set', at, v]], desc)
    },
  },
}
