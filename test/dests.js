// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What a port's output is wired to (see ui/portDests.js, Port_Metadata.md).
//
// The case this exists for: an XY pad on a compound's FACE drives a frequency
// knob buried inside it.  The UI graph holds a linked compound as its face
// alone, so it cannot see that knob -- and until this the pad guessed, by
// carrying a port NAME and reading whatever the face it landed on called it.
//
//   node test/dests.js
//
// Run test/build.sh first.
import {join} from 'path'
import {WORK} from './lib/harness.js'
import {check, same, done} from './lib/check.js'

const {fromPercent} = await import(join(WORK, 'engine/portScale.js'))

const {watchGraph, harvestGraph, dropGraph, destsOf, sourcesOf} =
  await import(join(WORK, 'ui/portDests.js'))

const con = (srcID, srcPort, dstID, dstPort) =>
  ({srcID, srcPort, dstID, dstPort})

// A log-scaled destination, so a depth is worth a lot of Hz
const FREQ = {type: 'signal', scale: 'log', min: 20, max: 20000,
  default: 1000, format: 'freq', label: 'cutoff'}

const pad = () => ({type: 'XYPad', name: 'XY Pad', x: 0, y: 0,
  inputs: {x: {type: 'scalar', min: -1, max: 1, default: 0, value: 0}},
  outputs: {x: {type: 'signal'}}})

const filt = (extra = {}) => ({type: 'FilterSVF', name: 'Filter', x: 3, y: 0,
  inputs: {freq: {...FREQ, value: 300, ...extra}}, outputs: {}})

const use = graph => {watchGraph(graph); dropGraph()}


console.log('a plain wire between two components')
{
  use({components: {p: pad(), f: filt({mod: 0.316, modMode: 'offset'})},
    connections: [con('p', 'x', 'f', 'freq')]})

  const [d, ...rest] = destsOf('p', 'x')
  check('one destination',      !!d && !rest.length)
  same('  named by what it is', [d?.label, d?.unit, d?.scale],
    ['Filter cutoff', 'freq', 'log'])

  // 300 Hz offset by 31.6% of a log 20..20000 travel -- the span the knob's own
  // ring draws, and what BufferEngine._span performs.
  //
  // Worked out here from the definition rather than taken from the code under
  // test: `log` is the geometric form shifted by 1, so that a min of 0 still
  // leaves a ratio (see engine/portCurve.js).  Getting this wrong by using the
  // UNSHIFTED form is a 1% error, which is why it is spelled out.
  //
  // BOTH ways from the base, because a signal runs -1..1: the port is driven
  // as readily to 33 Hz as to 2.6 kHz, and a control that mapped its position
  // across half of that would read wrong everywhere but the top.
  const oct = Math.log2(20001 / 21)
  const lo  = 301 * 2 ** (-0.316 * oct) - 1
  const hi  = 301 * 2 ** (0.316 * oct) - 1

  check('  and the reach it opens, in Hz',
    Math.abs(d.min - lo) < 1 && Math.abs(d.max - hi) < 1,
    `${Math.round(d.min)}..${Math.round(d.max)}, ` +
    `wanted ${Math.round(lo)}..${Math.round(hi)}`)

  // ...which is the base sitting at the middle of the span, not its floor
  same('  with the base in the middle of it',
    Math.round(fromPercent({min: d.min, max: d.max, scale: d.scale}, 0.5)),
    300)
}


console.log('\nan unmodulated destination reaches nowhere')
{
  use({components: {p: pad(), f: filt({mod: 0.316, modMode: 'offset'})},
    connections: [con('p', 'x', 'f', 'freq')]})
  const off = destsOf('p', 'x')[0]

  use({components: {p: pad(), f: filt()},
    connections: [con('p', 'x', 'f', 'freq')]})
  const raw = destsOf('p', 'x')[0]

  // No depth means the mode is raw, and raw is not an offset at all -- the
  // wire IS the value, so what it reaches is the whole travel
  same('raw takes the port',   [raw?.min, raw?.max], [20, 20000])
  check('offset does not',     off.max < 20000, `${Math.round(off.max)}`)
}


console.log('\n...through a compound face, which is an alias and not a layer')
{
  // The pad is INSIDE, its destination is inside, and the whole thing is a
  // linked compound the UI graph holds as its face alone
  const internals = {
    p: pad(),
    f: filt({mod: 0.316, modMode: 'offset'}),
  }

  const face = {type: 'compound', name: 'Sweet', ref: {lib: 'l', name: 'S'},
    x: 0, y: 0, inputs: {}, outputs: {}, state: {},
    ui: [{ui: 'xypad', input: 'x', ref: {id: 'p', port: 'x'}}]}

  use({components: {c: {...face}}, connections: []})
  same('the face alone resolves nothing', destsOf('c/p', 'x'), [])

  // ...and with the internals harvested at the funnel, it resolves
  harvestGraph('c', {...face, data: {graph: {components: internals,
    connections: [con('p', 'x', 'f', 'freq')]}}})

  const [d] = destsOf('c/p', 'x')
  check('the buried destination is found',   !!d)
  same('  named by what was wired',          d?.label, 'Filter cutoff')
  check('  with the same reach',
    Math.round(fromPercent({min: d.min, max: d.max, scale: d.scale}, 0.5))
      == 300)
}


console.log('\na wire into a face port lands on that port')
{
  // A face port answers for itself.  What it publishes is the leaf's spec
  // where it is an alias of one, and its OWN where it is not -- a control on
  // the face is a knob layered over the leaf, and the depth on the face is then
  // the external one (see AudioGraph._faceEdges).  Either
  // way it is the port the wire names, and resolving inward instead reported
  // the compound's internal modulation to whatever was wired to the outside.
  const inner = {f: filt({mod: 0.316, modMode: 'offset'})}
  const box = face => ({type: 'compound', name: 'Box', ref: {lib: 'l', name: 'B'},
    x: 3, y: 0, inputs: {cut: face}, outputs: {}, state: {},
    ui: [{ui: 'knob', input: 'cut', ref: {id: 'f', port: 'freq'}}]})

  const at = face => {
    const cfg = box(face)
    use({components: {p: pad(), b: cfg},
      connections: [con('p', 'x', 'b', 'cut')]})
    harvestGraph('b',
      {...cfg, data: {graph: {components: inner, connections: []}}})
    return destsOf('p', 'x')
  }

  // An alias: the face publishes the leaf's own port object, depth and all
  const [d, ...rest] = at({...FREQ, value: 300, mod: 0.316, modMode: 'offset'})
  check('one destination, not two',   !!d && !rest.length)
  // The COMPOUND, not the leaf: what was connected is the box.  The PORT is
  // called what the port calls itself, which on a face is the leaf's own
  // label -- that is what the hoist publishes, and what the knob on the face
  // is captioned with (see AudioGraph.SPEC)
  same('  the face, not the leaf inside it', [d?.comp, d?.label],
    ['Box', 'Box cutoff'])
  same('  with the base in the middle of its span',
    Math.round(fromPercent({min: d.min, max: d.max, scale: d.scale}, 0.5)), 300)

  // ...and a port of its own, holding a depth of its own over a range the face
  // restricts.  Nothing here knows which of the two it is looking at.
  const [own] = at({...FREQ, min: 100, max: 2000, value: 300, mod: 0.1,
    modMode: 'offset'})
  const oct = Math.log2(2001 / 101)
  const hi  = 301 * 2 ** (0.1 * oct) - 1

  check('the face\'s own depth, over the face\'s own range',
    Math.abs(own.max - hi) < 1, `${Math.round(own.max)}, wanted ${Math.round(hi)}`)
  check('  and not the leaf\'s', own.max < d.max, `${Math.round(own.max)}`)
}


console.log('\nfan-out is a list, in wiring order')
{
  const g = filt({mod: 0.5, modMode: 'offset'})
  g.name = 'Gate'
  g.inputs.freq.label = 'gate'

  use({components: {p: pad(), f: filt({mod: 0.316, modMode: 'offset'}), g},
    connections: [con('p', 'x', 'f', 'freq'),
      con('p', 'x', 'g', 'freq')]})

  same('both, and the element decides what to show',
    destsOf('p', 'x').map(d => d.label), ['Filter cutoff', 'Gate gate'])
}


console.log('\na face port resolves like a leaf')
{
  // A caller holding a compound's face port rather than the leaf behind it gets
  // the same answer: it should not have to know which of the two it has
  const internals = {p: pad(), f: filt({mod: 0.316, modMode: 'offset'})}
  const face = {type: 'compound', name: 'Sweet', ref: {lib: 'l', name: 'S'},
    x: 0, y: 0, inputs: {}, outputs: {out: {type: 'signal'}}, state: {},
    ui: [{ui: 'port', output: 'out', ref: {id: 'p', port: 'x'}}]}

  use({components: {c: {...face}}, connections: []})
  harvestGraph('c', {...face, data: {graph: {components: internals,
    connections: [con('p', 'x', 'f', 'freq')]}}})

  same('by the leaf',      destsOf('c/p', 'x').map(d => d.label),
    ['Filter cutoff'])
  same('...and by a face', destsOf('c', 'out').map(d => d.label),
    ['Filter cutoff'])
}


console.log('\na destination that declares no range')
{
  // A `signal` port declares neither min nor max.  An undefined bound is not a
  // range: it reached a formatter as a number and took the render down with it
  // the first time a pad was wired to one.
  const node = {type: 'Node', name: 'Node', x: 3, y: 0,
    inputs: {signal: {type: 'signal'}}, outputs: {}}

  use({components: {p: pad(), n: node},
    connections: [con('p', 'x', 'n', 'signal')]})

  const [d] = destsOf('p', 'x')
  same('reads as 0..1, which is what absent means', [d?.min, d?.max], [0, 1])
  check('  and every field is a number or a string',
    Number.isFinite(d.min) && Number.isFinite(d.max) &&
    typeof d.label == 'string')
}


console.log('\nand the same wire read backwards')
{
  // What a Console strip wants: the name of the box its audio came FROM.  One
  // source and not a list, because a second wire into a port replaces the
  // first rather than summing with it.
  const internals = {p: pad(), f: filt({mod: 0.316, modMode: 'offset'})}
  const box = {type: 'compound', name: 'Sweet', ref: {lib: 'l', name: 'S'},
    x: 0, y: 0, inputs: {}, outputs: {out: {type: 'signal'}}, state: {},
    ui: [{ui: 'port', output: 'out', ref: {id: 'p', port: 'x'}}]}

  const sink = {type: 'Console', name: 'Console', x: 6, y: 0,
    inputs: {audio0: {type: 'audio'}}, outputs: {}}

  use({components: {c: {...box}, k: sink},
    connections: [con('c', 'out', 'k', 'audio0')]})
  harvestGraph('c', {...box, data: {graph: {components: internals,
    connections: []}}})

  const from = sourcesOf('k', 'audio0')
  same('the box it came from, not the leaf', [from?.comp, from?.port],
    ['Sweet', 'out'])
  same('an unwired input has none', sourcesOf('k', 'nope'), null)
}


console.log('\nan unwired output')
{
  use({components: {p: pad()}, connections: []})
  same('has no destinations', destsOf('p', 'x'), [])
}


console.log('\nnaming a strip after what it is wired to')
{
  // One rule over two shapes: a Lanes lane and a Console strip are each a row
  // with a name field and ports of its own.
  // Outward first, then inward -- which is what makes a mixer strip work.
  const {configFor}  = await import(join(WORK, 'engine/faces.js'))
  const {stripLabel} = await import(join(WORK, 'ui/portDests.js'))
  const inst = (type, name, data) => ({...configFor(type, data), name})

  // Four lanes, so the one left unwired below is really there
  const four = {lanes: Array.from({length: 4}, () => ({name: '', clips: []})),
    order: [0, 1, 2, 3]}

  const box = {type: 'compound', name: 'Sweet', ref: {lib: 'l', name: 'S'},
    x: 0, y: 0, state: {},
    inputs: {gate: {type: 'signal'}}, outputs: {audio: {type: 'audio'}},
    ui: [{ui: 'port', input: 'gate', ref: {id: 'f', port: 'gate'}},
      {ui: 'port', output: 'audio', ref: {id: 'f', port: 'audio'}}]}

  const g = {components: {
    bs: inst('Lanes', 'Lanes', four), co: inst('Console', 'Console'),
    sp: {...box}, f: filt({mod: 0.316, modMode: 'offset'}),
  }, connections: [con('bs', 'note0', 'sp', 'gate'),
    con('sp', 'audio', 'co', 'audio0')]}

  use(g)
  harvestGraph('sp', {...box, data: {graph: {components:
    {f: inst('ADSREnvelope', 'ADSR')}, connections: []}}})

  // The compound, not the ADSR its gate really reaches: what was wired is the
  // box, which is what the user sees and named.  A GATE is the box and nothing
  // more -- "Sweet gate" is worse than "Sweet".
  same('an outward strip takes what it drives',
    stripLabel(g.components.bs, 'bs', 0), 'Sweet')
  same('an inward one takes what feeds it',
    stripLabel(g.components.co, 'co', 0), 'Sweet')
  same('a strip wired neither way borrows nothing',
    stripLabel(g.components.bs, 'bs', 3), null)

  // ...but a lane driving a CONTROL is named after the control.  Four lanes
  // into one compound all called after the compound say nothing at all, and
  // the name a face knob carries is what the user reads on it (see
  // portConfig.SPEC_KEYS, `label`).
  const knob = {...FREQ, value: 300, mod: 0.316, modMode: 'offset',
    label: 'Cutoff'}
  const g2 = {components: {
    au: inst('Lanes', 'Lanes', four),
    sp: {...box, inputs: {...box.inputs, cut: knob},
      ui: [...box.ui, {ui: 'knob', input: 'cut', label: 'Cutoff',
        ref: {id: 'f', port: 'freq'}}]},
  }, connections: [con('au', 'auto0', 'sp', 'cut')]}

  use(g2)
  harvestGraph('sp', {...g2.components.sp, data: {graph: {components:
    {f: filt({mod: 0.316, modMode: 'offset'})}, connections: []}}})

  same('a lane on a control is named after it',
    stripLabel(g2.components.au, 'au', 0), 'Sweet Cutoff')
  check('  which is what the destination reports',
    destsOf('au', 'auto0')[0]?.ctrl, `${destsOf('au', 'auto0')[0]?.ctrl}`)
}


done('dests')
