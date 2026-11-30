// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {DIVISIONS}          from './MusicalTime.js'
import {NOTE_LABELS, SCALES, CHANNEL_LABELS} from './note.js'
import {SVF_TYPES}          from '../algo/SVF.js'
import {LADDER_TYPES, LADDER_MODES} from '../algo/Ladder.js'

// Named value sets, so a set more than one component offers is written once.
//
// A `choices` list splices one in by naming it `<name>`, which is what lets a
// set be EXTENDED -- `['off', '<svf>']` -- or two of them COMBINED, an entry
// here included.  Expansion happens once, where a config is built (see
// portConfig.normalizeConfig), so nothing downstream knows any of this exists.
//
// What values a port takes is the component's type definition, so this is the
// type-def side of the app: a face element may narrow a set to a subset of it
// and never name one (see components/uiElement.js, elSpec).
//
// An entry is its values, or {values, labels} where a value is not what it is
// called -- a pitch class is 0..11 and reads C..B.  Those labels are what the
// values ARE, so they travel with the set; a label an ELEMENT gives is a remap
// of its own, for its own sake -- 'Pentatonic Maj' shortened to fit three grid
// cells -- and wins over these (see SelectCtrl).
export const ENUMS = {
  divisions: DIVISIONS,
  notes:     {values: Object.keys(NOTE_LABELS).map(Number),
    labels: NOTE_LABELS},
  channels:  {values: Object.keys(CHANNEL_LABELS).map(Number),
    labels: CHANNEL_LABELS},
  // The scales themselves.  A component that also offers a set of its own adds
  // it -- `['<scales>', CUSTOM]` -- which is why Custom is not in here
  scales:    Object.keys(SCALES),
  svf:       SVF_TYPES,
  // The ladder's shapes overlap the SVF's names on purpose -- an lp24 is an
  // lp24 wherever it is read -- and they are still two sets, since a ladder
  // has no shelf and its band-passes come in two orders.  What tells the
  // curves apart is the `mode` port beside it and not the value (see
  // svfMag.bandParams).
  ladder:     LADDER_TYPES,
  ladderMode: LADDER_MODES,
}


const REF = /^<(.+)>$/

const setOf = name => {
  const e = ENUMS[name]
  return Array.isArray(e) ? {values: e} : e
}


// `choices` with every `<name>` in it spliced out into what that set holds, as
// {values, labels}.  Null where there was nothing to expand, so a list that
// names no set is left as the identical object it arrived as.
//
// A value already in the list is not added again: two sets may overlap, and a
// project stores the VALUE, so the first occurrence is what fixes the order.
//
// `seen` guards the recursion, since a set here may name another: `a: ['<b>']`
// against `b: ['<a>']` would not otherwise return.  A name already on the way
// down contributes nothing -- what it holds is being added by the frame that
// named it.
export function expandChoices(choices, seen = new Set()) {
  const isRef = c => typeof c == 'string' && REF.test(c)
  if (!Array.isArray(choices) || !choices.some(isRef)) return null

  const values = []
  const labels = {}

  const add = (v, label) => {
    if (values.includes(v)) return
    values.push(v)
    if (label != undefined) labels[v] = label
  }

  for (const c of choices) {
    if (!isRef(c)) {add(c); continue}

    const name = REF.exec(c)[1]
    if (seen.has(name)) continue

    const set = setOf(name)
    if (!set) throw new Error(`No such enum: <${name}>`)

    // Its own splices first, so a set built out of others brings their labels
    const inner = expandChoices(set.values, new Set([...seen, name]))
    const from  = inner ?? set

    for (const v of from.values) add(v, from.labels?.[v] ?? set.labels?.[v])
  }

  return {values, labels: Object.keys(labels).length ? labels : undefined}
}


// One port spec or `controls` entry, in place.  Labels the spec already carries
// win: those are its own, and what a set brings is only what its values are
// called where nothing says otherwise.
export function expandSpec(spec) {
  const got = expandChoices(spec?.choices)
  if (!got) return

  spec.choices = got.values
  if (got.labels) spec.labels = {...got.labels, ...spec.labels}
}
