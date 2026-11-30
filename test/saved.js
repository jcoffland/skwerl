// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What a save keeps of a component (engine/saved.js): a class component only
// what is its own -- the rest its class's, laid on again as it loads -- and a
// compound its internals the same way; and `withClass` laying the class back
// under a saved one, for what reads a stored compound with no worker.
//
//   node test/saved.js     (regenerate test/.work first: test/build.sh)
import {join} from 'path'
import {WORK} from './lib/harness.js'
import {check, same, done} from './lib/check.js'

const {configFor} = await import(join(WORK, 'engine/faces.js'))
const {saved, savedJSON, withClass} =
  await import(join(WORK, 'engine/saved.js'))

const filter = () => {
  const c = configFor('FilterSVF')
  Object.assign(c.layout, {x: 3, y: 4})
  c.disabled = true
  c.name     = 'Low'
  c._index   = 7
  c.inputs.freq.value = 1234
  c.inputs.res.value  = c.inputs.res.default
  return c
}


console.log('a class component')
{
  const full = filter()
  const s    = saved(full)

  same('keeps what is its own', Object.keys(s).sort(),
    ['disabled', 'inputs', 'layout', 'name', 'type'])
  same('...and of each port what it owns, a value at its default too',
    [s.inputs.freq, s.inputs.res],
    [{value: 1234}, {value: full.inputs.res.default}])
  check('...not its range, face or outputs', s.inputs.freq.min == undefined &&
    !s.ui && !s.outputs && !s.cat && !('_index' in s))
  check('saving what was saved changes nothing',
    savedJSON(s) == savedJSON(full))

  const back = withClass(s)
  same('withClass: the class laid back under it', [back.inputs.freq.min,
    back.inputs.freq.max, back.inputs.freq.value, back.ui.length, back.cat],
  [full.inputs.freq.min, full.inputs.freq.max, 1234, full.ui.length, full.cat])
  same('...and what is its own as it was', [back.name, back.layout,
    back.disabled], [full.name, full.layout, true])
}


console.log('a compound')
{
  const leaf = filter()
  const comp = {type: 'compound', name: 'Box', layout: {x: 0, y: 0},
    inputs: {cut: {type: 'signal', value: 0.5, min: 0, max: 1}}, outputs: {},
    state: {}, ui: [{ui: 'knob', input: 'cut', ref: {id: 'f', port: 'freq'}}],
    data: {graph: {components: {f: leaf}, connections: []}}}

  const s = saved(comp)
  same('its leaves kept as any class component',
    Object.keys(s.data.graph.components.f).sort(),
    ['disabled', 'inputs', 'layout', 'name', 'type'])
  same('...its own face kept, its ports to what they own',
    [s.ui, s.inputs.cut], [comp.ui, {type: 'signal', value: 0.5}])

  withClass(s)
  same('withClass fills its leaves', s.data.graph.components.f.inputs.freq.max,
    leaf.inputs.freq.max)
}

done('saved')
