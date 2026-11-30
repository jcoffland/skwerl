// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// `v-help` -- where the help for this element lives.
//
// A ref is DERIVED and not typed out: the file is the declaring component's own
// name, and the section is the name the thing already has -- a tool's key, a
// menu item's action, a tab's key.  So a declaration is short, it cannot drift
// from the prefix half of a ref, and the same names the test enumerates are the
// ones the UI asks for (see test/help.js).
//
//   v-help                    what this area IS: its file's opening text
//   v-help="'tool.snap'"      a section of it
//   v-help="'Curve:state.pts'"  somewhere else outright -- a ref names its file
//   v-help="null"             nothing here: whatever CONTAINS it answers
//   v-help="chain"            candidates worked out elsewhere (a face element)
//   v-help="{chain, label}"   ...and what to call what they explain
//
// Bare is the area itself, so `null` and not a missing value is how a thing
// with no help of its own steps aside: a tool without a key must fall through
// to its toolbar rather than claim a section nobody wrote.
//
// It writes `data-help` for the walk to find, and hands anything that is not a
// plain ref over by node (see help/panel.js).

import {setChain}        from './panel.js'
import {helpArea, uiRef} from './uiRef.js'


const apply = (el, binding) => {
  const v    = binding.value
  const area = helpArea(binding.instance)

  const at = v == undefined || typeof v == 'string'
    ? {chain: v === null ? null : [{ref: uiRef(area, v ?? '')}]}
    : Array.isArray(v) ? {chain: v} : {chain: v.chain, label: v.label}

  const ref = at.chain?.find(c => c.ref)?.ref

  // The attribute is what `closest` walks, so it is there even where the
  // candidates are text and there is no ref to put in it
  if (at.chain?.length) el.dataset.help = ref ?? ''
  else delete el.dataset.help

  setChain(el, at.chain?.length ? at : null)
}


export default {mounted: apply, updated: apply}
