// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A growing component's rules: how much of its face shows, how big it is, and
// what its count means (see src/engine/grow.js).  How many strips there ARE is
// derived from what refers to them, which is engine/strips.js -- and tested
// here too, since the two answer the same question from either end.
//
//   node test/grow.js       (regenerate test/.work first: test/build.sh)
import {growShown, growCount, growSize, growIndex, growDim, growHit}
  from '../src/engine/grow.js'
import {stripsFor} from '../src/engine/grow.js'
import {join}      from 'path'
import {WORK}      from './lib/harness.js'
import {same as check, done} from './lib/check.js'

// strips.js reaches the component registry, which is Vite's glob until the
// mirror rewrites it -- so that one comes from the built tree (test/build.sh)
const {applyStrips, stripEdit, stripWire, stripKeys} =
  await import(join(WORK, 'engine/strips.js'))
// A face is laid out on the main thread alone, so a config with one comes
// from here rather than from the schema builder (see engine/faces.js)
const {configFor} = await import(join(WORK, 'engine/faces.js'))
const {default: Patch} = await import(join(WORK, 'engine/Patch.js'))
const {stripsNeeded, heldPorts, settleStrips, pendingGraph, stripsTo} =
  await import(join(WORK, 'engine/strips.js'))
const {default: OutputSelect} = await import(join(WORK, 'audio/OutputSelect.js'))
const {cellH} = await import(join(WORK, 'engine/layout.js'))


// A console, as src/audio/Console.js declares itself: one cell per strip, plus
// the master's own
const con = (strips = 1) => ({
  layout: {width: 1 + strips, height: 5},
  grow: {count: 'strips', port: 'audio', max: 4, x: 1, base: 1},
  data: {strips},
})

const el = (i, spare) => ({ui: spare ? 'port' : 'fader', grow: i, spare})


console.log('the count')
check('starts at what the data says', growCount(con(1)), 1)
check('clamped to the maximum', growCount(con(99)), 4)
check('never none', growCount(con(0)), 1)
check('a component that does not grow has none', growCount({}), 0)

console.log('\nwhat shows')
check('an element with no strip always does',
  growShown(con(2), {ui: 'knob'}), true)
check('strip 0 of two', growShown(con(2), el(0)), true)
check('strip 1 of two', growShown(con(2), el(1)), true)
check('strip 2 of two does not', growShown(con(2), el(2)), false)
// The spare is the reach for the strip after the last one, so it waits until
// the last one is actually being used: a component nobody has wired is one
// port, not one and a spare
const feeds = (...ports) => ({in: new Set(ports), out: new Set()})

check('its spare port does once the last strip is wired',
  growShown(con(2), el(2, true), feeds('audio1')), true)
check('...but not while that strip is still free',
  growShown(con(2), el(2, true), feeds('audio0')), false)
check('...nor with nothing wired at all',
  growShown(con(2), el(2, true)), false)
check('and no spare past the maximum',
  growShown(con(4), el(4, true), feeds('audio3')), false)

console.log('\nwhat is greyed')
const wired = feeds('audio0', 'audio2')

check('a channel with a wire is not', growDim(con(3), el(0), wired), false)
check('one with nothing feeding it is', growDim(con(3), el(1), wired), true)
check('another wired one is not', growDim(con(3), el(2), wired), false)
check('its port stays as it was', growDim(con(3), el(1, true), wired), false)
check('the master is not a channel',
  growDim(con(3), {ui: 'fader'}, wired), false)
check('nothing is wired yet', growDim(con(3), el(0), undefined), true)
check('a component that does not grow never greys',
  growDim({}, el(0), wired), false)

console.log('\nthe footprint')
check('one cell per strip, over the base', growSize(con(3), 3),
  {width: 4, height: 5})
check('the other axis is left alone', growSize(con(1), 1),
  {width: 2, height: 5})

console.log('\nwhich strip a port belongs to')
check('audio2', growIndex(con(), 'audio2'), 2)
check('audio0', growIndex(con(), 'audio0'), 0)
check('a port of another kind', growIndex(con(), 'gain2'), -1)
check('not a strip port at all', growIndex(con(), 'freq'), -1)
check('the bare name a strip`s are built on', growIndex(con(), 'audio'), -1)

// A component that grows on a wired OUTPUT: the same rules, read off the
// other end of the wire.  Half a cell per strip so two share a row, and a width
// the grip owns -- a fixture, so the machinery is tested on its own.
console.log('\ngrowing on an output')
const HALF = 0.5

const aut = (strips = 1) => ({
  layout: {width: 6, height: Math.ceil(strips * HALF)},
  grow: {count: 'outs', port: 'out', side: 'output', max: 4, y: HALF},
  data: {outs: strips},
})

console.log('\nwhat the count decides')
check('a wired output is not greyed',
  growDim(aut(2), {ui: 'curve', grow: 0},
    {in: new Set(), out: new Set(['out0'])}), false)
check('an unwired one is',
  growDim(aut(2), {ui: 'curve', grow: 1},
    {in: new Set(), out: new Set(['out0'])}), true)
check('the input side is not what it reads',
  growDim(aut(2), {ui: 'curve', grow: 0},
    {in: new Set(['out0']), out: new Set()}), true)
check('two strips to a row, downwards', growSize(aut(3), 3),
  {width: 6, height: 2})
check('one strip still takes a whole row', growSize(aut(1), 1),
  {width: 6, height: 1})
check('...and so does the second', growSize(aut(2), 2), {width: 6, height: 1})
check('a resized width survives growing', growSize(
  {...aut(3), layout: {...aut(3).layout, width: 11}}, 3),
  {width: 11, height: 2})


// Where a Lanes lane is drawn.  It is a function of the index and the COUNT,
// worked out when the face is built rather than as it is rendered (see
// faces.js, stripEl), so these read the built face and not the element.
console.log('\nwhere a lane is drawn')
{
  const LANE = 0.5, FOOT = 0.25    // as audio/Lanes.js lays its face out
  const built = n => configFor('Lanes', {order: [...Array(n).keys()],
    lanes: Array.from({length: n}, () => ({name: '', clips: []}))})

  const cfg   = built(1)
  const curve = (c, i) => c.ui.find(e => e.ui == 'lanes' && e.grow == i)
  const port  = (c, name) => c.ui.find(e => e.output == name)
  const tall  = n => growSize(cfg, n).height

  check('half a cell per lane', cfg.grow.y, LANE)
  check('as tall as its lanes and the foot need', [1, 2, 3, 16].map(tall),
    [1, 2, 2, 9])
  check('...and no taller than that', cfg.resize.maxY,
    Math.ceil(cfg.grow.max * LANE))

  // The lanes share out what the round up to whole cells leaves, with the foot
  // under them, so there is no empty half row
  check('one lane fills the row it is given', curve(built(1), 0).h, 1 - FOOT)
  check('...and two share what two cells leave', curve(built(2), 0).h,
    (2 - FOOT) / 2)

  // A lane's outputs are px, from the top of its own lane, however tall the
  // lane came out (see faces.stripEl, Lanes.outT)
  const three = built(3)
  const top   = curve(three, 1).t * cellH(tall(3))

  check('a lane`s outputs start 4px into its own lane',
    port(three, 'audio1').t, top + 4)
  check('...12px apart', [port(three, 'note1').t, port(three, 'auto1').t],
    [top + 16, top + 28])

  check('every lane is drawn inside the box', [1, 3, 16].every(n =>
    curve(built(n), n - 1).t + curve(built(n), n - 1).h <= tall(n)), true)
  check('...and every output with it', [1, 3, 16].every(n =>
    built(n).ui.filter(e => e.ui == 'port' && e.output)
      .every(e => e.t + 8 <= tall(n) * cellH(tall(n)))), true)
}


// A lane is BUILT when it is asked for, and no spare: a Lanes grows by asking,
// not by wiring, so there is no port to reach for (see strips.stripsFor).
// That is the whole cost of a component: what it holds, not what it could.
console.log('\nwhat a component holds')
{
  const holds = n => {
    const cfg = configFor('Lanes', {order: [...Array(n).keys()],
      lanes: Array.from({length: n}, () => ({name: '', clips: []}))})
    return {outs: Object.keys(cfg.outputs).length,
      lanes: cfg.ui.filter(e => e.ui == 'lanes').length}
  }

  check('one lane, three outputs', holds(1), {outs: 3, lanes: 1})
  check('three lanes, nine', holds(3), {outs: 9, lanes: 3})
}


// Which strip a right-click landed on, as a fraction of the box: what the
// component menu names when it offers to delete one (see GridComponent)
console.log('\nwhat the pointer is over')
{
  const c = con(3)     // three strips of a cell each, past the master's own
  const a = aut(4)     // four strips of half a cell, two to a row

  // Three strips of a cell each from the left, the master past them: four
  // cells, so a channel is a quarter of the box
  check('the first channel is at the near edge',
    growHit(c, {x: 0.1, y: 0.5}), 0)
  check('...and the third is the last of them',
    growHit(c, {x: 0.6, y: 0.5}), 2)
  check('the master past them is no channel',
    growHit(c, {x: 0.95, y: 0.5}), -1)
  check('a strip is read down the box', growHit(a, {x: 0.5, y: 0.1}), 0)
  check('...half a cell at a time', growHit(a, {x: 0.5, y: 0.3}), 1)
  check('...and the last one is the last one', growHit(a, {x: 0.5, y: 0.9}), 3)
  check('a component that does not grow has no strips to hit',
    growHit({}, {x: 0.5, y: 0.5}), -1)
}


// A strip out of the MIDDLE of an Output Select, a component that grows by
// wiring its outputs
console.log('\na strip out of the middle')
{
  const cfg = configFor('OutputSelect', {outs: 3})

  const wire = stripWire(OutputSelect, cfg, 1)
  check('the deleted output`s wire goes', wire('out1'), null)
  check('...and the one above it comes down', wire('out2'), 'out1')

  Patch.apply(cfg, stripEdit(cfg, 1, 1).patch)

  check('the count comes down', growCount(cfg), 2)
  check('the top output is the one that goes, bar the spare',
    Object.keys(cfg.outputs), ['out0', 'out1', 'out2'])
}

// A strip exists while something REFERS to it: a wire on one of its ports, a
// compound's face naming one, or data it holds.  The count follows those rather
// than watermarking them (see engine/strips.js).
console.log('\nwhat holds a strip')
{
  const needs = (type, data, ...ports) =>
    stripsNeeded(configFor(type, data), new Set(ports))

  const CON = {strips: 1, labels: []}

  check('nothing on it is one strip', needs('Console', CON), 1)
  check('a wire on the spare holds it', needs('Console', CON, 'audio1'), 2)
  check('...and so does any other port of that strip',
    needs('Console', {...CON, strips: 3}, 'gain2'), 3)
  check('a hole below the top one is held all the same',
    needs('Console', {...CON, strips: 5}, 'audio3'), 4)
  check('the count comes DOWN when the wire goes',
    needs('Console', {...CON, strips: 5}), 1)

  // A console channel is held by its wire alone (grow `hold: 'wires'`)
  const set = (data, port, value) => {
    const cfg = configFor('Console', data)
    cfg.inputs[port].value = value
    return stripsNeeded(cfg, new Set())
  }

  check('a moved fader does not hold a channel',
    set({...CON, strips: 4}, 'gain3', 20), 1)
  check('...and nor does a name',
    needs('Console', {strips: 4, labels: ['a', 'b', 'c', 'd']}), 1)

  // The other end of the wire: an Output Select grows on a wired OUTPUT.  Only
  // a port that EXISTS can be named, which is the whole reach of a reference
  // -- a wire to a port nothing declares was dropped long before this.
  check('an output holds a strip',
    needs('OutputSelect', {outs: 3}, 'out2'), 3)

  // A Lanes' lanes are its own to count: they are added by asking, so nothing
  // here ever moves one
  check('an explicit component is exempt',
    stripsNeeded(configFor('Lanes'), new Set(['note3'])), 0)
  check('and so is one that does not grow at all',
    stripsNeeded(configFor('Math'), new Set()), 0)
}


// ...and what it was set to goes with it: the names of the strips trimmed off,
// and the values of the one left as the spare
console.log('\nwhat an unwired channel leaves behind')
{
  const cfg = configFor('Console', {strips: 4, labels: ['a', 'b', 'c', 'd']})
  cfg.inputs.gain1.value = 20
  cfg.inputs.pan1.value  = -1
  cfg.inputs.gain3.value = 20

  const edit = stripsTo(cfg, 1)
  Patch.apply(cfg, edit.patch)

  check('one channel is left', growCount(cfg), 1)
  check('the names above it are gone', cfg.data.labels, ['a'])
  check('the spare is reset', [cfg.inputs.gain1.value, cfg.inputs.pan1.value],
    [0, 0])
  check('the rest are gone', 'gain3' in cfg.inputs, false)
}


console.log('\nwhat the graph holds')
{
  const graph = {
    components: {
      con: configFor('Console', {strips: 4, labels: []}),
      gen: configFor('PhaseGen'),
    },
    connections: [{srcID: 'gen', srcPort: 'phase',
      dstID: 'con', dstPort: 'audio1'}],
  }

  check('both ends of a wire are held',
    [...(heldPorts(graph).get('con') ?? [])], ['audio1'])
  check('four channels held by one wire settle to two',
    settleStrips(graph), [{id: 'con', n: 2}])

  // A compound's face is the other kind of reference: a hoisted channel has no
  // internal wire at all, so without this every compound holding one would
  // collapse the moment its editor was opened.  Nothing to move means the face
  // held all four.
  const face = [{ui: 'port', input: 'ch3', ref: {id: 'con', port: 'audio3'}}]
  check('...unless the face outside names one', settleStrips(graph, face), [])

  check('nothing to say when everything agrees',
    settleStrips({components: {}, connections: []}), [])
}

// The UI settles from the wires as an edit will LEAVE them, not as it holds
// them: a command is applied by the worker and echoed back, so the graph is a
// tick behind (see Grid.settle).  One settle per edit, over every change in it.
console.log('\nthe wires an edit leaves behind')
{
  const con = (src, port, dst = 'sink') =>
    ({srcID: src, srcPort: port, dstID: dst, dstPort: 'in'})

  const graph = {
    components: {sel: configFor('OutputSelect', {outs: 3}), sink: {}, gen: {}},
    connections: [con('sel', 'out0'), con('sel', 'out2')],
  }

  const ports = g => g.connections.map(c => c.srcPort)

  check('a delete takes its wire out',
    ports(pendingGraph(graph, [{del: con('sel', 'out2')}])), ['out0'])
  check('an add puts one in',
    ports(pendingGraph(graph, [{add: con('sel', 'out1')}])),
    ['out0', 'out2', 'out1'])
  check('a deleted component takes every wire on it',
    ports(pendingGraph(graph, [{gone: 'sel'}])), [])
  check('...and goes itself',
    Object.keys(pendingGraph(graph, [{gone: 'sel'}]).components),
    ['sink', 'gen'])

  // The reroute that used to lose its wire: the delete and the add are halves
  // of ONE edit, so settling between them would drop `out3` -- the very port
  // the add is about to name, which addConnection would then reject.
  const reroute = [{del: con('sel', 'out2')}, {add: con('sel', 'out3')}]

  check('a reroute onto the spare keeps the port it lands on',
    settleStrips(pendingGraph(graph, reroute)), [{id: 'sel', n: 4}])
  check('...where settling on the delete alone would have taken it',
    settleStrips(pendingGraph(graph, [reroute[0]])), [{id: 'sel', n: 1}])
}


// A strip's dot has to be REACHABLE, and the spare's is the one that gets left
// behind: it belongs to a strip that does not exist yet, so an element placed on
// its own strip is drawn past the end of the box and the component clips it.
// That is how the Mix Pan shipped -- its port stepped 80 CELLS a strip, because
// the px formula was written without `units: 'px'` -- and nothing caught it.
console.log('\nevery strip dot is inside the box')
{
  const {default: registry} = await import(join(WORK, 'engine/ComponentRegistry.js'))
  const {hasStrips} = await import(join(WORK, 'engine/strips.js'))

  const DOT = 0.12    // a dot is a fixed 8px square; this is about that in cells

  for (const [type, klass] of Object.entries(registry)) {
    if (!hasStrips(klass)) continue

    const bad = []

    for (const n of [1, 2, 3, 8]) {
      const cfg = configFor(type, {...klass.config.data, [klass.config.grow.count]: n})
      const box = growSize(cfg, growCount(cfg))

      for (const el of cfg.ui) {
        if (el.ui != 'port' || el.grow == undefined) continue

        // Whichever axis it is placed on, in cells of the component's own box
        const t = el.units == 'px' ? el.t / 85 : el.t
        const l = el.units == 'px' ? el.l / 85 : el.l

        if (t != undefined && box.height < t + DOT)
          bad.push(`n=${n} ${el.input ?? el.output} t=${t.toFixed(2)} > ${box.height}`)
        if (l != undefined && 0 < l && box.width < l + DOT)
          bad.push(`n=${n} ${el.input ?? el.output} l=${l.toFixed(2)} > ${box.width}`)
      }
    }

    check(`${type}: no dot past the edge`, bad.slice(0, 3), [])
  }
}


done('grow')
