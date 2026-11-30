// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import registry, {parse, stemName} from '../engine/MediaRegistry.js'
import {eqPorts, eqDefaults, eqMerge} from '../engine/eqFile.js'

// Landing a set of EQ settings on a component -- from a preset, from a file
// picked in the gallery, or from one dropped on the curve.
//
// One copy, because the panel's toolbar and the curve's drop target are the same
// operation and have to undo the same way.  The EQ keeps its settings in PORT
// VALUES rather than in `config.data`, so this is `set-value` per port and not a
// patch: none of the media mixins fit it (see engine/eqFile.js).
export default {
  computed: {
    // A panel is handed `id`, a face element's view `compID`; both name the
    // same component, and only one of them is ever present
    eqID() {return this.compID ?? this.id},
  },


  methods: {
    // Over the component's own defaults, so whatever the settings do not mention
    // goes back to its default rather than carrying over from what was there
    // (see eqMerge).  A preset that says nothing is therefore Flat.
    eqOver(settings) {
      return eqMerge(eqDefaults(this.comp), settings ?? {})
    },


    // One undo step, however many ports moved.  A value already where it is
    // asked to be is not an edit, so landing the setting you are already on
    // fills no undo stack.
    applyEQ(settings, desc) {
      const pairs = eqPorts(settings, this.comp)
      if (!pairs.length) return

      this.$root.command('begin-block', desc)

      for (const [port, end] of pairs) {
        const start = this.comp.inputs[port]?.value
        if (start !== end)
          this.$root.command('set-value', {id: this.eqID, port, start, end})
      }

      this.$root.command('end-block')
    },


    // A `.skwerl-eq` from the library, wherever it came from
    async loadEQ(uri) {
      if (!uri) return

      try {
        const file = await registry.json(uri)
        this.applyEQ(this.eqOver(file), `load ${stemName(parse(uri).path)}`)

      } catch (e) {
        this.$root.message(`Could not read EQ settings: ${e.message}`)
      }
    },
  },
}
