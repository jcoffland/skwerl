// A growing component's rules: how much of its face shows, how big it is, and
// what its count means (see src/engine/grow.js).  How many strips there ARE is
// derived from what refers to them, which is engine/strips.js -- and tested
// here too, since the two answer the same question from either end.
//
//   node test/grow.js       (regenerate test/.work first: test/build.sh)
import {growShown, growCount, growSize, growIndex, growDim, growHit}
  from '../src/engine/grow.js'
import Automation from '../src/audio/Automation.js'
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

// An Automation, which grows on a wired OUTPUT: the same rules, read off the
// other end of the wire
console.log('\ngrowing on an output')
// As src/audio/Automation.js declares itself: half a cell per lane so two share
// a row, a width the grip owns, and a port on each lane that waits at the bottom
// of the last one while it is the spare.  Mirrored rather than imported so the
// machinery is tested on its own; `the real thing` below is what keeps the two
// from drifting apart.
const LANE = 0.5, PAD = 0.03, DOT = 0.12

const aut = (lanes = 1) => ({
  layout: {width: 6, height: Math.ceil(lanes * LANE)},
  grow: {count: 'lanes', port: 'out', side: 'output', max: 4, y: LANE},
  data: {lanes},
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
check('two lanes to a row, downwards', growSize(aut(3), 3),
  {width: 6, height: 2})
check('one lane still takes a whole row', growSize(aut(1), 1),
  {width: 6, height: 1})
check('...and so does the second', growSize(aut(2), 2), {width: 6, height: 1})
check('a resized width survives growing', growSize(
  {...aut(3), layout: {...aut(3).layout, width: 11}}, 3),
  {width: 11, height: 2})


// Where a lane is drawn.  It is a function of the index and the COUNT, worked
// out when the face is built rather than as it is rendered (see faces.js,
// stripEl), so these read the built face and not the element.
console.log('\nwhere a lane is drawn')
{
  const built = n => configFor('Automation',
    {...Automation.config.data, lanes: n})

  const cfg   = built(1)
  const el    = (c, ui, i) => c.ui.find(e => e.ui == ui && e.grow == i)
  const port  = (c, i) => el(c, 'port', i)
  const curve = (c, i) => el(c, 'curve', i)

  check('half a cell per lane', cfg.grow.y, LANE)
  check('as tall as its lanes need', [1, 2, 3, 16].map(
    n => growSize(cfg, n).height), [1, 1, 2, 8])
  check('...and no taller than that', cfg.resize.maxY,
    Math.ceil(cfg.grow.max * LANE))

  // The spare's port is the next lane's, so it cannot be drawn on that lane --
  // there isn't one.  It waits at the bottom of the last lane there IS, which
  // is inside the box; on its own lane it would be half a cell below it, where
  // the component clips it.
  check('a lane`s own port is on its own lane', port(built(3), 1).t, 0.69)
  check('the spare is at the bottom of the last lane',
    port(built(3), 3).t, 1.35)
  check('...which is inside the box',
    port(built(3), 3).t < growSize(cfg, 3).height, true)
  check('and it moves onto its own lane once that exists',
    port(built(4), 3).t, 1.69)

  // Two lanes to a row, so the one lane there is has a whole row to itself and
  // fills it -- and the spare waiting on it waits at the bottom of that row
  check('one lane fills the row it is given', curve(built(1), 0).h, 0.94)
  check('...and two share it', curve(built(2), 0).h, 0.44)
  check('the spare waits at the bottom of the row', port(built(1), 1).t, 0.85)
  check('...which is where it waits once two lanes share that row',
    port(built(2), 2).t, 0.85)
  check('lane 0`s own port does not move for it', port(built(1), 0).t, 0.19)

  check('every lane is drawn inside the box', [1, 3, 16].every(n =>
    curve(built(n), n - 1).t + curve(built(n), n - 1).h <=
      growSize(cfg, n).height), true)
}


// A lane is BUILT when it is counted, and one more so the spare has a port to
// be reached by (see engine/strips.js).  That is the whole cost of a component:
// what it holds, not what it could hold.
console.log('\nwhat a component holds')
{
  const holds = n => {
    const cfg = configFor('Automation', {...Automation.config.data, lanes: n})
    return {outs: Object.keys(cfg.outputs).length,
      lanes: cfg.ui.filter(e => e.ui == 'curve').length}
  }

  check('one lane, and the spare', holds(1), {outs: 2, lanes: 2})
  check('three lanes, and the spare', holds(3), {outs: 4, lanes: 4})
  check('at the maximum there is no spare left',
    holds(Automation.config.grow.max),
    {outs: Automation.config.grow.max, lanes: Automation.config.grow.max})
}


// Which strip a right-click landed on, as a fraction of the box: what the
// component menu names when it offers to delete one (see GridComponent)
console.log('\nwhat the pointer is over')
{
  const c = con(3)     // three strips of a cell each, past the master's own
  const a = aut(4)     // four lanes of half a cell, two to a row

  // Three strips of a cell each from the left, the master past them: four
  // cells, so a channel is a quarter of the box
  check('the first channel is at the near edge',
    growHit(c, {x: 0.1, y: 0.5}), 0)
  check('...and the third is the last of them',
    growHit(c, {x: 0.6, y: 0.5}), 2)
  check('the master past them is no channel',
    growHit(c, {x: 0.95, y: 0.5}), -1)
  check('a lane is read down the box', growHit(a, {x: 0.5, y: 0.1}), 0)
  check('...half a cell at a time', growHit(a, {x: 0.5, y: 0.3}), 1)
  check('...and the last one is the last one', growHit(a, {x: 0.5, y: 0.9}), 3)
  check('a component that does not grow has no strips to hit',
    growHit({}, {x: 0.5, y: 0.5}), -1)
}


// A lane out of the MIDDLE of an Automation: the same machinery a Beat Seq lane
// is deleted by (see test/seq.js), on a component that grows by wiring
console.log('\na lane out of the middle')
{
  const cfg = {...Automation.config}
  cfg.data  = {lanes: 3, labels: ['a', 'b', 'c'],
    clips: [[{at: 0, len: 1, bars: 1}], [{at: 0, len: 2, bars: 2}],
      [{at: 0, len: 3, bars: 3}]], snap: true, laneH: 60}
  // `applyStrips` takes the KEYS the strips are named by now, not a count --
  // for a positional component like this one they are 0..n-1, which is what
  // `stripKeys` hands back when the class does not say otherwise (see
  // strips.stripKeys, and docs/Lanes.md for the class that does)
  applyStrips(Automation, cfg, stripKeys(Automation, cfg))

  const wire = stripWire(Automation, cfg, 1)
  check('the deleted lane`s wire goes', wire('out1'), null)
  check('...and the one above it comes down', wire('out2'), 'out1')

  Patch.apply(cfg, stripEdit({...cfg, type: 'Automation'}, 1, 1).patch)

  check('the count comes down', growCount(cfg), 2)
  check('...the clips close up',
    cfg.data.clips.map(l => l[0]?.bars), [1, 3])
  check('...and the names with them', cfg.data.labels, ['a', 'c'])
  check('the top lane`s port is the one that goes',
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
  const AUT = {lanes: 1, labels: [], clips: []}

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

  // The other end of the wire: an Automation grows on a wired OUTPUT.  Only a
  // port that EXISTS can be named, which is the whole reach of a reference --
  // a wire to a port nothing declares was dropped long before this.
  check('an output holds a lane',
    needs('Automation', {...AUT, lanes: 3}, 'out2'), 3)

  // ...and data holds one with no wire at all, which is what a clip dropped
  // on a lane is.  An empty LIST is the blank here, so a lane with no clips on
  // it holds nothing however far up the stack it sits.
  check('a clip on a lane holds it',
    needs('Automation', {...AUT, clips: [[], [], [{at: 0, len: 4}]]}), 3)
  check('...but a lane with no clips holds nothing',
    needs('Automation', {...AUT, clips: [[], [], []]}), 1)
  check('a name typed on a lane holds it',
    needs('Automation', {...AUT, labels: ['a', 'b']}), 2)
  check('...and a blank one does not',
    needs('Automation', {...AUT, labels: ['a', '']}), 1)

  // A Beat Seq's lanes are its own to count: they are added by asking, so
  // nothing here ever moves one
  check('an explicit component is exempt',
    stripsNeeded(configFor('BeatSeq'), new Set()), 0)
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
