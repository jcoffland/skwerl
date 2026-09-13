// A compound's face port is its OWN port (see docs/Port_Metadata.md,
// AudioGraph._faceEdges).  What that has to mean, and what each of these is
// here to hold:
//
//  - The TRAVEL a knob on the face has is the leaf's, as the face element
//    exposes it -- and a modulation depth is a fraction of a travel, so the
//    same one has to be used on screen and in the sound.  An external
//    modulation of a restricted face knob swept the LEAF's whole range, which
//    is the bug this file was written for.
//  - A stored value is not touched by that restriction.  It is in the port's
//    units and it means what it says; a face showing one decade of a knob
//    passes on a setting from outside that decade, exactly as it did when the
//    knob merely could not display it.
//  - The leaf keeps its own contract.  A restriction on a face is an affordance
//    of the face, not a narrowing of the component inside it.
//  - A control mapping made ON the face drives the face port -- over the
//    travel the face exposes, and nothing else.
//
//   node test/proxy.js
//
// Run test/build.sh first.  test/base.js covers the base a knob drives the leaf
// through; this is about the knob.
import {join} from 'path'
import {installGlobals, Engine, WORK} from './lib/harness.js'
import {check, same, done} from './lib/check.js'

await installGlobals()

// MIDIHandler binds a page unload handler in its constructor
globalThis.window ??= {addEventListener() {}}

const {default: MIDIHandler} = await import(join(WORK, 'engine/MIDIHandler.js'))
const {default: CtrlMap}     = await import(join(WORK, 'engine/CtrlMap.js'))
const {default: MsgType}     = await import(join(WORK, 'engine/MsgType.js'))

const con = (srcID, srcPort, dstID, dstPort) =>
  ({srcID, srcPort, dstID, dstPort})

// Relative, because the DSP reaches a value through LogScaler's table while
// the arithmetic below is exact (see engine/portCurve.js)
const near = (a, b, tol = 3e-3) => Math.abs(a / b - 1) < tol


// ------------------------------------------------------------- the arithmetic
//
// Written out rather than imported, so a case is checked against the
// DEFINITION and not against the code performing it.  `log` is the geometric
// form SHIFTED BY 1, so that a min of 0 still leaves a ratio; using the
// unshifted form is a 1% error, which is enough to look like a pass.
const OCT = s => Math.log2((s.max + 1) / (s.min + 1))

const posOf = (s, v) => s.scale == 'log'
  ? Math.log2((v + 1) / (s.min + 1)) / OCT(s) : (v - s.min) / (s.max - s.min)

const valAt = (s, p) => s.scale == 'log'
  ? (s.min + 1) * 2 ** (p * OCT(s)) - 1 : s.min + p * (s.max - s.min)

// A position is 0..1 of a travel and the scalers clamp it there, so an offset
// that would leave the port does not (see BufferEngine._span)
const clamp = p => p < 0 ? 0 : 1 < p ? 1 : p

// What the whole chain is worth: a knob at `value` on the FACE's travel, moved
// `mod` by a full-scale signal, landing as a position on the LEAF's travel,
// where the compound's own modulation departs from it.
const predict = (face, leaf, {value, mod = 0, inner = 0}) => {
  const at = valAt(face, clamp(posOf(face, value) + mod))
  return valAt(leaf, clamp(posOf(leaf, at) + inner))
}


// ------------------------------------------------------------------ the patch
//
// One FreqKnob inside a compound, because its output IS its modulated input --
// so what comes out is the number under test -- and because a log 0.1..20000
// travel is where a depth misread as a fraction of the wrong range is
// unmissable rather than subtle.
const LEAF = {min: 0.1, max: 20000, scale: 'log'}

// `el` is what the face element says about the port; `mod`/`modMode` what the
// compound wires INSIDE itself.  Driven by a pad held at 1, so the internal
// modulation is at full scale and its arithmetic is one term.
const box = ({el = {}, leaf = {}, driven = true, value = 1000} = {}) => ({
  type: 'compound', name: 'Box', x: 3, y: 0,
  inputs: {freq: {type: 'signal'}}, outputs: {out: {type: 'signal'}}, state: {},
  ui: [{ui: 'knob', input: 'freq', ref: {id: 'k', port: 'freq'}, ...el},
    {ui: 'port', output: 'out', ref: {id: 'k', port: 'freq'}}],
  data: {graph: {components: {
    k:   {type: 'FreqKnob', x: 0, y: 0, inputs: {freq: {value, ...leaf}}},
    // Always there, wired or not: whether the compound DRIVES that leaf is
    // what a wire decides, and a live one has to have something to come from
    lfo: {type: 'XYPad', x: 0, y: 2, inputs: {x: {value: 1}}},
  }, connections: driven ? [con('lfo', 'x', 'k', 'freq')] : []}},
})

// `face` is what the INSTANCE stores on its face port -- a value, a depth, a
// mapping -- which is what a saved project arrives carrying.  `mod` is the same
// depth SET, which is the gesture that puts one there; the two have to agree,
// and only the second reaches a face port that is an alias of another face's.
// `ext` wires a pad held at 1 into it, which is the automation.
async function load(cfg, {face, mod, ext} = {}) {
  const e = new Engine({rate: 48000})

  if (face) cfg = {...cfg, inputs: {...cfg.inputs, freq: face}}

  await e.load({components: {v: cfg, out: {type: 'AudioOut', x: 8, y: 0},
    ...(ext ? {a: {type: 'XYPad', name: 'Pad', x: 0, y: 6,
      inputs: {x: {value: 1}}}} : {})},
  connections: [con('v', 'out', 'out', 'audio'),
    ...(ext ? [con('a', 'x', 'v', 'freq')] : [])]})

  if (mod != undefined)
    e.graph.command('set-value', {id: 'v', port: 'freq', key: 'mod', end: mod})

  return e
}

const heard = e => {
  const buf = e.run(8)[0]
  return buf[buf.length - 1]
}

const facePort = e => e.graph.graph.components.v.inputs.freq
const leafPort = (e, at = 'v/k') => e.graph.components.get(at).config.inputs.freq

// The knob a wire onto a face port layers over the leaf: an entry on the leaf's
// own port, tagged with the level it was drawn at and carrying the face port's
// config (see AudioComponent.connect, BufferEngine._fold)
const layerOf = (e, at = 'v/k', port = 'freq') =>
  e.graph.components.get(at)?.layers(port)?.[0]

// The graph as the MAIN THREAD holds it.  The worker's own has an entry per
// flattened leaf and per proxy; none of those is echoed -- a compound rides up
// as one enriched add-comp (see AudioGraph.onCommand, `_expanding`) -- so what
// the UI has is the top level, each compound carrying its internals in `data`.
const uiGraph = e => ({
  connections: e.graph.graph.connections,
  components: Object.fromEntries(Object.entries(e.graph.graph.components)
    .filter(([id]) => !id.includes('/'))),
})


console.log('the travel a depth is a fraction of')
{
  // The bug.  Same patch, same 20% depth, one restriction between them: with
  // the face showing 100..2000 the pad sweeps a fifth of THAT, and reading the
  // depth off the leaf's 0.1..20000 instead put the port at the top of its
  // range and left it there.
  const FACE = {min: 100, max: 2000, scale: 'log'}
  const inner = {mod: 0.1, modMode: 'offset'}

  const wide = await load(box({leaf: inner}), {face: {mod: 0.2}, ext: true})
  const want = predict(LEAF, LEAF, {value: 1000, mod: 0.2, inner: 0.1})
  const got  = heard(wide)
  check('unrestricted, the face travels what the leaf travels',
    near(got, want), `${got.toFixed(1)} want ${want.toFixed(1)}`)

  const narrow = await load(box({el: FACE, leaf: inner}),
    {face: {mod: 0.2}, ext: true})
  const rWant = predict(FACE, LEAF, {value: 1000, mod: 0.2, inner: 0.1})
  const rGot  = heard(narrow)
  check('restricted, it travels the restriction',
    near(rGot, rWant), `${rGot.toFixed(1)} want ${rWant.toFixed(1)}`)

  // ...or the case above proves nothing
  check('  which is not the same number',
    !near(rWant, want, 0.1), `${rWant.toFixed(1)} vs ${want.toFixed(1)}`)

  // The same depth SET rather than loaded: what the user does with a
  // shift-drag, arriving as a command on the face port
  const set = await load(box({el: FACE, leaf: inner}), {mod: 0.2, ext: true})
  const sGot = heard(set)
  check('and a depth set is a depth loaded',
    near(sGot, rWant), `${sGot.toFixed(1)} want ${rWant.toFixed(1)}`)
}


console.log('\na wire is what layers a face knob over a leaf')
{
  // ONE rule: a CONTROL on the face is a port of its own -- its own value, its
  // own depth, its own address -- and a WIRE onto it is what layers it over the
  // leaf.  Without one the knob is a number, written onto the leaf, which costs
  // nothing per block (see AudioGraph._seedFace).
  //
  // Whether the leaf is driven from inside, or the face narrows the port,
  // decides none of it: those decide what the port IS, not whether anything is
  // modulating it.
  const FACE = {min: 100, max: 2000, scale: 'log'}

  for (const [what, cfg] of [
    ['driven and narrowed', box({el: FACE, leaf: {mod: 0.1, modMode: 'offset'}})],
    ['narrowed only',       box({el: FACE, driven: false})],
    ['driven only',         box({})],
    ['neither',             box({driven: false})],
  ]) {
    const e = await load(cfg)

    check(`${what}: nothing layered over the leaf`, !layerOf(e),
      [...e.graph.components.keys()].join(' '))
    check('  the face port still its own', facePort(e) !== leafPort(e))
    same('  and what it holds is on the leaf',
      leafPort(e).value, facePort(e).value)

    // ...and a wire onto it is what makes the layer
    e.graph.command('add-comp', {id: 'a', config:
      {type: 'XYPad', x: 0, y: 6, inputs: {x: {value: 1}}}})
    e.graph.command('add-con', con('a', 'x', 'v', 'freq'))

    check('  until a wire arrives', !!layerOf(e))
    same('  which lands on it',  layerOf(e)?.con.srcID, 'a')
    same('  at the level it was drawn at', layerOf(e)?.level, '')
    check('  carrying the face`s own port', layerOf(e)?.spec === facePort(e))
  }

  // A restriction still decides the TRAVEL, which is what a depth is a
  // fraction of
  const e = await load(box({el: FACE, driven: false}),
    {face: {mod: 0.2}, ext: true})
  const want = predict(FACE, LEAF, {value: 1000, mod: 0.2})
  const got  = heard(e)
  check('and a restriction is that travel', near(got, want),
    `${got.toFixed(1)} want ${want.toFixed(1)}`)
}


console.log('\n...and a PORT on a face is the leaf\'s own port')
{
  // A dot is a wire THROUGH the face: no knob, no position, nothing to
  // modulate.  Layering one turns a signal into a knob position and never
  // reaches the modulation the leaf was set up to apply -- velocity into a
  // gain that scales it, which is how the shipped instruments are wired.
  const dot = {
    type: 'compound', name: 'Box', x: 3, y: 0,
    inputs: {freq: {type: 'signal'}}, outputs: {out: {type: 'signal'}},
    state: {},
    ui: [{ui: 'port', input: 'freq', ref: {id: 'k', port: 'freq'}},
      {ui: 'port', output: 'out', ref: {id: 'k', port: 'freq'}}],
    data: {graph: {components: {
      k: {type: 'FreqKnob', x: 0, y: 0, inputs: {freq: {value: 1000}}},
    }, connections: []}},
  }

  const e = await load(dot)
  check('  the face IS the leaf\'s port', facePort(e) === leafPort(e))

  // ...so a wire into it is the leaf's SOURCE, at the leaf's own level and in
  // the leaf's own mode
  e.graph.command('add-comp', {id: 'a', config:
    {type: 'XYPad', x: 0, y: 6, inputs: {x: {value: 0.25}}}})
  e.graph.command('add-con', con('a', 'x', 'v', 'freq'))
  same('  and a wire into it reaches the leaf',
    e.graph.components.get('v/k').sourceAt('freq')?.con.srcID, 'a')
  same('  at the leaf\'s own level',
    e.graph.components.get('v/k').sourceAt('freq')?.level, 'v')
  check('  as a source, not a layer', !layerOf(e))
}


console.log('\nwhat the face publishes is what the face exposes')
{
  const e = await load(box({el: {min: 100, max: 2000, format: 'duration'},
    leaf: {mod: 0.1, modMode: 'offset'}}))
  const face = facePort(e)

  same('the restriction, and the units written on the element',
    [face.min, face.max, face.scale, face.format],
    [100, 2000, 'log', 'duration'])

  // Never widened: what values a port takes is part of the component's type
  // definition, and an element decides how much of it to show (see narrowSpec)
  const wide = await load(box({el: {min: 0.001, max: 40000},
    leaf: {mod: 0.1, modMode: 'offset'}}))
  same('an element cannot widen it',
    [facePort(wide).min, facePort(wide).max], [0.1, 20000])

  // And the leaf goes on being what it is: a face is an affordance of the
  // face, not a narrowing of the component inside it
  same('the leaf keeps its own contract',
    [leafPort(e).min, leafPort(e).max], [0.1, 20000])
  check('  with its own modulation still on it', leafPort(e).mod == 0.1,
    `${leafPort(e).mod}`)
  check('  which is not on the face', facePort(e).mod == undefined,
    `${facePort(e).mod}`)
}


console.log('\na value outside the travel on show')
{
  // The Delay Lama case: its vibrato knob starts at one cycle a minute and the
  // entry's own value is zero.  Clamping the value into the face's range gave
  // it a vibrato its author had turned off -- so the value means what it says
  // and the knob is simply off its own end.
  const e = await load(box({el: {min: 100, max: 2000}, value: 5,
    leaf: {mod: 0.1, modMode: 'offset'}}))

  check('is kept, not brought inside', facePort(e).value == 5,
    `${facePort(e).value}`)

  const want = predict(LEAF, LEAF, {value: 5, inner: 0.1})
  const got  = heard(e)
  check('  and reaches the leaf as itself',
    near(got, want), `${got.toFixed(2)} want ${want.toFixed(2)}`)
}


console.log('\na scale the face changes')
{
  // `scale` is how a value READS, and there is no contract to narrow, so an
  // element replaces it.  Then the face's travel and the leaf's are different
  // CURVES over the same range -- which is the case that says the position
  // handed on is placed on the leaf's curve and not on the face's.
  //
  // Written out, since an element that says nothing about `scale` inherits the
  // port's: absent is not linear, it is unsaid.
  const FACE = {min: 0.1, max: 20000, scale: 'linear'}
  const e = await load(box({el: FACE, leaf: {mod: 0.1, modMode: 'offset'}}),
    {face: {mod: 0.2}, ext: true})

  same('the face reads linear', facePort(e).scale, 'linear')

  const want = predict(FACE, LEAF, {value: 1000, mod: 0.2, inner: 0.1})
  const got  = heard(e)
  check('  and a fifth of a linear travel is four kHz of it',
    near(got, want), `${got.toFixed(1)} want ${want.toFixed(1)}`)
  check('  which the leaf\'s own curve would not give',
    !near(want, predict(LEAF, LEAF, {value: 1000, mod: 0.2, inner: 0.1}), 0.1))
}


console.log('\na compound inside a compound')
{
  // The outer element points at the inner compound's FACE port, which is a
  // port like any other -- so it narrows the same way, and what the outer
  // exposes is narrowed against what the inner already exposed.
  const outer = (el = {}, inner = {}) => ({
    type: 'compound', name: 'Outer', x: 3, y: 0,
    inputs: {freq: {type: 'signal'}}, outputs: {out: {type: 'signal'}},
    state: {},
    ui: [{ui: 'knob', input: 'freq', ref: {id: 'b', port: 'freq'}, ...el},
      {ui: 'port', output: 'out', ref: {id: 'b', port: 'out'}}],
    data: {graph: {components: {
      b: box({el: inner, leaf: {mod: 0.1, modMode: 'offset'}}),
    }, connections: []}},
  })

  const IN  = {min: 100, max: 2000, scale: 'log'}
  const OUT = {min: 500, max: 20000, scale: 'log'}

  {
    // Set rather than stored: with no narrowing of its own the outer face port
    // IS the inner face's, so the depth belongs to that port and a command is
    // what puts it there
    const e = await load(outer({}, IN), {mod: 0.2, ext: true})
    const want = predict(IN, LEAF, {value: 1000, mod: 0.2, inner: 0.1})
    const got  = heard(e)
    check('the inner restriction reaches the outer face',
      near(got, want), `${got.toFixed(1)} want ${want.toFixed(1)}`)
  }

  {
    const e = await load(outer(OUT), {mod: 0.2, ext: true})
    const want = predict(OUT, LEAF, {value: 1000, mod: 0.2, inner: 0.1})
    const got  = heard(e)
    check('...and the outer one applies where the inner has none',
      near(got, want), `${got.toFixed(1)} want ${want.toFixed(1)}`)
  }

  {
    // Both: the narrower end of each bound, which is one restriction and not
    // two layers of one
    const e = await load(outer(OUT, IN), {mod: 0.2, ext: true})
    const both = {min: 500, max: 2000, scale: 'log'}

    same('two restrictions narrow to their overlap',
      [facePort(e).min, facePort(e).max], [500, 2000])

    const want = predict(both, LEAF, {value: 1000, mod: 0.2, inner: 0.1})
    const got  = heard(e)
    check('  and that is the travel', near(got, want),
      `${got.toFixed(1)} want ${want.toFixed(1)}`)
  }
}


console.log('\nan enum face port is passed through')
{
  // A choice has no travel to expose and no curve to put a position on
  const e = new Engine({rate: 48000})
  await e.load({components: {
    v: {type: 'compound', name: 'Box', x: 3, y: 0,
      inputs: {op: {type: 'enum'}}, outputs: {}, state: {},
      ui: [{ui: 'select', input: 'op', ref: {id: 'm', port: 'op'}}],
      data: {graph: {components: {
        m: {type: 'Math', x: 0, y: 0, inputs: {op: {value: 'x'}}},
        s: {type: 'XYPad', x: 0, y: 2, inputs: {x: {value: 1}}},
      }, connections: [con('s', 'x', 'm', 'x')]}}},
    out: {type: 'AudioOut', x: 8, y: 0},
  }, connections: []})

  check('nothing to layer over it', !layerOf(e, 'v/m', 'op'),
    [...e.graph.components.keys()].join(' '))
  same('and the face is the leaf\'s port',
    e.graph.graph.components.v.inputs.op.value, 'x')
}


console.log('\nnothing outside the worker knows how it is done')
{
  // The layering is behind the face.  Outside, the port is an ordinary control
  // on an ordinary component -- so nothing on the main thread has a rule about
  // it, and none of them can drift from the worker's (see ui/portDests.js)
  const e = await load(box({el: {min: 100, max: 2000},
    leaf: {mod: 0.1, modMode: 'offset'}}), {ext: true})

  check('the compound crosses as one component',
    !Object.keys(uiGraph(e).components).some(id => id.includes('/')),
    Object.keys(uiGraph(e).components).join(' '))
  same('and the face carries a port like any other',
    [typeof facePort(e).value, facePort(e).type], ['number', 'signal'])
}


console.log('\na control mapping made on the face')
{
  // A mapping belongs to the port, and the port a user maps on a face is the
  // FACE's.  CtrlMap used to skip a compound's own inputs -- true while a face
  // port WAS the leaf's, and behind a proxy it left the mapping bound to
  // nothing at all (see portConfig.mappedPorts).
  const MAP = {id: 'dev-0-7', mode: 'abs', sens: 0.0025}
  const FACE = {min: 100, max: 2000, scale: 'log'}

  // Mapped the way a knob's menu maps it: a command on the port the user is
  // looking at, which is the face's.  Where that port is an ALIAS the write
  // lands on the leaf, because they are one object; where it is a proxy it
  // lands on the proxy.  Either way one port carries it (see ComponentGraph.
  // setValue), and this is the path a saved project reloads through as well.
  const bind = async (cfg, state = MAP) => {
    const e = await load(cfg)
    e.graph.command('set-value',
      {id: 'v', port: 'freq', key: 'midi', end: state})

    const midi  = new MIDIHandler()
    const sent  = []
    const cmds  = []

    const engine = {
      mapMIDI: (state, cb) => midi.map(state, cb),
      sendMsg(type, index, value) {
        sent.push([index, value])
        // Into the port's own mailbox, which is what the worker does with it
        if (type == MsgType.VALUE) e.msgIdx.get(index)?.({type, data: value})
      },
    }

    const map = new CtrlMap(engine, {graph: uiGraph(e),
      addListener() {}, removeListener() {}}, (...a) => cmds.push(a))

    return {e, midi, map, sent, cmds}
  }

  // A CC at full scale, three messages, since a handler needs three to decide
  // what kind of control it is looking at
  const cc = midi => midi.handle('dev', [0xb0, 7, 127])

  {
    const {e, midi, map, sent} = await bind(
      box({el: FACE, leaf: {mod: 0.1, modMode: 'offset'}}))

    same('the face port is bound, once', [...map.mapped.keys()], ['v.freq.midi'])
    check('  the face port carrying the mapping',
      facePort(e).midi?.id == MAP.id, JSON.stringify(facePort(e).midi))
    check('  and the leaf left out of it', leafPort(e).midi == undefined)

    cc(midi)
    same('a control message reaches that port',
      sent.map(([i]) => i), [facePort(e).index ?? facePort(e)._index])

    // Full scale over the RESTRICTION -- the top of what the face exposes, not
    // the top of what the leaf could reach
    const want = predict(FACE, LEAF, {value: 2000, inner: 0.1})
    const got  = heard(e)
    check('  and sweeps the travel the face exposes',
      near(got, want), `${got.toFixed(1)} want ${want.toFixed(1)}`)
    check('  which is short of the leaf\'s own range',
      got < 20000 * 0.9, `${got.toFixed(1)}`)

    map.destroy()
  }

  {
    // A mapping made on the face binds the FACE's port, wherever the compound
    // is or is not driving the leaf itself -- one rule, one binding
    const {e, map} = await bind(box({driven: false}))

    same('with nothing driving the leaf, the same', [...map.mapped.keys()],
      ['v.freq.midi'])
    check('  the face port being its own', facePort(e) !== leafPort(e))

    map.destroy()
  }

  {
    // A mapping INSIDE the compound is a different port and keeps its own
    const {map} = await bind(
      box({el: FACE, leaf: {mod: 0.1, modMode: 'offset', midi:
        {id: 'dev-0-8', mode: 'abs', sens: 0.0025}}}))

    same('a face mapping and a leaf mapping are two',
      [...map.mapped.keys()].sort(), ['v.freq.midi', 'v/k.freq.midi'])

    map.destroy()
  }
}


console.log('\na wire made inside a compound, while it runs')
{
  // What USED to change here: a component stood in front of the leaf and was
  // created only where it was needed, so wiring a modulation inside an open
  // sub-editor moved which port the outside was addressing -- and until the
  // project was reloaded an external automation went on displacing that new
  // internal wire.
  //
  // Nothing moves now.  The two wires are two LEVELS of one port: the external
  // one is the knob on the face, the internal one is the leaf's own, and
  // neither can take the other's slot (see level.js).
  const e = await load(box({driven: false}), {ext: true})

  check('the face port is layered over the leaf before any of it', !!layerOf(e))
  same('  with the external wire on it', layerOf(e)?.con.srcID, 'a')

  // The wire an open sub-editor sends: prefixed, at the top level
  e.graph.command('add-con', con('v/lfo', 'x', 'v/k', 'freq'))

  check('wiring one inside changes nothing about the layer',
    layerOf(e)?.spec === facePort(e))
  same('  the external wire stays put', layerOf(e)?.con.srcID, 'a')
  same('  and the internal one takes the leaf',
    e.graph.components.get('v/k').sourceAt('freq')?.con.srcID, 'v/lfo')
  same('  one port, two levels',
    e.graph.components.get('v/k').sources.get('freq').map(s => s.level),
    ['', 'v'])

  // ...and taking it away again leaves the face port exactly as it was
  e.graph.command('set-value', {id: 'v', port: 'freq', key: 'mod', end: 0.25})
  e.graph.command('del-con', con('v/lfo', 'x', 'v/k', 'freq'))

  check('unwiring leaves it alone too', layerOf(e)?.spec === facePort(e))
  same('  the knob keeping what was set on it',
    [facePort(e).value, facePort(e).mod], [1000, 0.25])
}


console.log('\nand a range narrowed on the face, while it runs')
{
  const FACE = {min: 100, max: 2000, scale: 'log'}
  const inner = {mod: 0.1, modMode: 'offset'}
  const e = await load(box({leaf: inner}), {mod: 0.2, ext: true})

  const wide = predict(LEAF, LEAF, {value: 1000, mod: 0.2, inner: 0.1})
  check('unrestricted to start with', near(heard(e), wide),
    `${heard(e).toFixed(1)} want ${wide.toFixed(1)}`)

  // What the face editor's range fields write
  e.graph.command('edit', {id: 'v', patch:
    [['set', ['ui', 0, 'min'], 100], ['set', ['ui', 0, 'max'], 2000]]})

  const want = predict(FACE, LEAF, {value: 1000, mod: 0.2, inner: 0.1})
  check('the restriction takes effect without a reload', near(heard(e), want),
    `${heard(e).toFixed(1)} want ${want.toFixed(1)}`)
  same('  and the face publishes it',
    [facePort(e).min, facePort(e).max], [100, 2000])

  // ...and off again
  e.graph.command('edit', {id: 'v', patch:
    [['set', ['ui', 0, 'min'], undefined], ['set', ['ui', 0, 'max'], undefined]]})
  check('widening it again puts the travel back', near(heard(e), wide),
    `${heard(e).toFixed(1)} want ${wide.toFixed(1)}`)
}


console.log('\n...and an element re-pointed at another leaf')
{
  // The face editor can point a knob somewhere else, and the port in front of
  // it goes with it: the travel it mirrors is the new leaf's, and the leaf it
  // used to drive gets its own knob back -- or it would sit at a base from a
  // proxy that is not about it any more, for good.
  // Two CLASSES, because a travel is what a class declares: min and max stored
  // on an instance are echoed in the file and ignored by the engine (see
  // AudioComponent, and docs/Engine_Architecture.md).  A FreqKnob sweeps
  // 0.1..20000 on a log curve, a ValueKnob -1..1 linear, and each passes its
  // modulated port straight out.
  const two = {
    type: 'compound', name: 'Two', x: 3, y: 0,
    inputs: {freq: {type: 'signal'}}, outputs: {out: {type: 'signal'}}, state: {},
    ui: [{ui: 'knob', input: 'freq', ref: {id: 'k', port: 'freq'}},
      {ui: 'port', output: 'out', ref: {id: 'j', port: 'value'}}],
    data: {graph: {components: {
      k:   {type: 'FreqKnob', x: 0, y: 0,
        inputs: {freq: {value: 1000, mod: 0.1, modMode: 'offset'}}},
      j:   {type: 'ValueKnob', x: 2, y: 0,
        inputs: {value: {value: 0, mod: 0.25, modMode: 'offset'}}},
      lfo: {type: 'XYPad', x: 0, y: 2, inputs: {x: {value: 1}}},
    }, connections: [con('lfo', 'x', 'k', 'freq'),
      con('lfo', 'x', 'j', 'value')]}},
  }

  const e = await load(two)
  same('the face is on the first leaf\'s travel',
    [facePort(e).min, facePort(e).max], [0.1, 20000])
  same('  and what it holds is on that leaf',
    e.graph.components.get('v/k').config.inputs.freq.value, facePort(e).value)

  e.graph.command('edit', {id: 'v', patch:
    [['set', ['ui', 0, 'ref'], {id: 'j', port: 'value'}]]})

  check('re-pointed, the other leaf takes what the knob holds',
    e.graph.components.get('v/j').config.inputs.value.value ==
    facePort(e).value,
    `${e.graph.components.get('v/j').config.inputs.value.value}`)

  // The travel it mirrors is the new leaf's -- both what the face publishes
  // and, since a base is a position ALONG it, what the sound comes to
  same('the face publishes the new leaf\'s travel',
    [facePort(e).min, facePort(e).max], [-1, 1])
  // ...and the knob is on that port now, so it reads that port -- a frequency
  // carried onto a -1..1 travel would leave it pinned past its own top
  same('  and stands where that port stands', facePort(e).value, 0)

  const J = {min: -1, max: 1}
  const want = predict(J, J, {value: facePort(e).value, inner: 0.25})
  check('  and that is what it sounds', Math.abs(heard(e) - want) < 2e-3,
    `${heard(e).toFixed(3)} want ${want.toFixed(3)}`)
  check('  the leaf it left keeping its own',
    e.graph.components.get('v/k').config.inputs.freq.value == 1000,
    `${e.graph.components.get('v/k').config.inputs.freq.value}`)
}


console.log('\nwhat an automation lane wired to a face knob reads')
{
  // The same patch, asked from the UI's side (see ui/portDests.js).  A lane is
  // drawn over 0..1 whatever it drives, so what it reports is the only thing
  // that gives its numbers a meaning -- and resolving INWARD reported the
  // modulation the compound has wired inside itself to whatever was wired to
  // the outside of it.
  const {watchGraph, dropGraph, destsOf} =
    await import(join(WORK, 'ui/portDests.js'))

  const FACE = {min: 100, max: 2000, scale: 'log', format: 'duration'}
  const e = await load(box({el: FACE, leaf: {mod: 0.1, modMode: 'offset'}}),
    {face: {mod: 0.2}, ext: true})

  watchGraph(uiGraph(e))
  dropGraph()

  const [d, ...rest] = destsOf('a', 'x')
  check('one destination, the compound', !!d && !rest.length)
  same('  named and read as the face has it',
    [d?.label, d?.unit, d?.scale], ['Box freq', 'duration', 'log'])

  // BOTH ways from the knob, because a signal runs -1..1 (see reachOf), and
  // over the FACE's travel: 20% of 100..2000, not 20% of the leaf's range
  const lo = valAt(FACE, posOf(FACE, 1000) - 0.2)
  const hi = valAt(FACE, posOf(FACE, 1000) + 0.2)
  check('  reaching what the external depth opens up',
    near(d.min, lo) && near(d.max, hi),
    `${d.min.toFixed(1)}..${d.max.toFixed(1)} ` +
    `want ${lo.toFixed(1)}..${hi.toFixed(1)}`)

  // What it used to say: the leaf's own 10% around the same knob, which is the
  // compound's business and no part of what the lane drives
  const inner = valAt(LEAF, posOf(LEAF, 1000) + 0.1)
  check('  and not the modulation inside the compound',
    !near(d.max, inner, 0.1), `${d.max.toFixed(1)} vs ${inner.toFixed(1)}`)
}


console.log('\nand the UI is left holding the port it has to drive')
{
  // The other half of a live change.  A control reads its range and writes its
  // value through the port config the UI holds, and addresses the worker by
  // that port's `_index` -- so when a face port stops being the leaf's and
  // becomes one of its own, the UI has to end up holding the new one.  It
  // cannot work an index out for itself; it CAN work out that the port is its
  // own, from the same rule over its own copy (see CompoundMap.faceInput).
  //
  // Which left a face knob driving the leaf's port, where the layer overrode
  // whatever it wrote -- the knob moved and nothing happened.
  const {default: CompGraphHistory} =
    await import(join(WORK, 'engine/CompGraphHistory.js'))

  const e = await load(box({driven: false}))

  // The UI's copy: the enriched add-comp echo, structure-cloned as postMessage
  // delivers it, and a sub-editor over the compound's own graph -- which is
  // that same object, not a copy of it (see App.makeSubGraph)
  const cfg  = JSON.parse(JSON.stringify(e.graph.graph.components.v))
  const root = new CompGraphHistory({components: {v: cfg}, connections: []}, true)
  const sub  = new CompGraphHistory(cfg.data.graph, true)
  sub._self  = cfg

  // App.onEngineCommand: an echo for the open compound or one of its leaves
  // goes to the sub-editor with the path taken off, and an id-less marker
  // follows it there (see App.toSub, App.stripPath)
  const strip = (d, fn) => {
    if (typeof d == 'string') return fn(d)
    const o = {...d}
    for (const k of ['id', 'srcID', 'dstID']) if (k in o) o[k] = fn(o[k])
    return o
  }

  e.graph.addListener((cmd, data) => {
    data = data && JSON.parse(JSON.stringify(data))
    const ids = cmd == 'del-comp' ? [data]
      : data?.id != undefined ? [data.id] : [data?.srcID, data?.dstID]

    if (data == undefined || ids.some(i => i == 'v' || i?.startsWith('v/')))
      sub.command(cmd, data && strip(data, s => s.replace(/^v\/?/, '')))
    else root.command(cmd, data)
  })

  const agree = what => {
    const w = facePort(e), u = cfg.inputs.freq
    const k = c => JSON.stringify([c._index, c.min, c.max, c.value, c.mod])
    same(what, k(u), k(w))
  }

  const index = () => facePort(e)._index

  agree('at load')
  const was = index()

  e.graph.command('add-con', con('v/lfo', 'x', 'v/k', 'freq'))
  agree('a wire made inside it')
  check('  the compound gaining nothing of its own',
    Object.keys(cfg.data.graph.components).join() == 'k,lfo',
    Object.keys(cfg.data.graph.components).join(' '))
  same('  and no undo step for it', [root._undo.length, sub._undo.length],
    [0, 1])                                    // the wire, and nothing else

  e.graph.command('edit', {id: 'v', patch:
    [['set', ['ui', 0, 'min'], 100], ['set', ['ui', 0, 'max'], 2000]]})
  agree('a range narrowed on the face')

  e.graph.command('del-con', con('v/lfo', 'x', 'v/k', 'freq'))
  agree('the wire taken away again')

  e.graph.command('edit', {id: 'v', patch:
    [['set', ['ui', 0, 'min'], undefined], ['set', ['ui', 0, 'max'], undefined]]})
  agree('and the restriction lifted')

  // The whole point of the face port owning its own mailbox: the UI addresses
  // one port for the life of the patch, whatever comes and goes in front of
  // the leaf (see AudioGraph._mapFace)
  same('and the port it addresses never moved', index(), was)
}


console.log('\nand a face control added while it runs is addressable at once')
{
  // An index is handed out where the ports are, so a port the UI has never
  // been told about is one its controls cannot drive: a knob dropped on a face
  // was dead until the next stop and play.  Handed over as DATA -- nothing
  // about the graph changed that the UI does not know, so there is nothing to
  // undo (see AudioGraph._handIndices).
  const rows = []
  const e = await load(box({driven: false}))
  e.graph.ctx.ports = r => rows.push(...r)

  // What the face editor issues when a control is dragged onto a face
  e.graph.command('edit', {id: 'v', patch: [
    ['set', ['inputs', 'more'], {type: 'signal'}],
    ['set', ['ui', 2], {ui: 'knob', input: 'more',
      ref: {id: 'lfo', port: 'y'}}]]})

  const cfg = e.graph.graph.components.v.inputs.more
  check('the new port has an index', Number.isInteger(cfg._index),
    `${cfg._index}`)
  same('  and it is handed over', rows.filter(r => r.port == 'more')
    .map(r => [r.id, r.port, r._index]), [['v', 'more', cfg._index]])
}


console.log('\na wire stored from before the port existed')
{
  // The case every saved project is in.  A wire onto a face knob was made when
  // that port WAS the leaf's, so its depth is on the leaf -- and a port that
  // says nothing about its mode reads RAW, which would take the leaf to the
  // bottom of its range the moment a port went in front of it.  obsidian-5
  // came back with two filters at 20 Hz.
  //
  // The depth is the only evidence of what the wire meant, so it is what
  // decides.
  const stored = (leaf, driven) => box({driven, leaf})

  {
    // A depth on the leaf, nothing driving it inside: that depth can only have
    // been for the wire, so it comes across with it
    const e = await load(stored({mod: 0.2}, false), {ext: true})

    same('the depth crosses to the face port',
      [facePort(e).mod, facePort(e).modMode], [0.2, 'offset'])

    const want = predict(LEAF, LEAF, {value: 1000, mod: 0.2})
    const got  = heard(e)
    check('  so it sounds as it did', near(got, want),
      `${got.toFixed(1)} want ${want.toFixed(1)}`)
  }

  {
    // No depth anywhere: raw was meant and raw is kept -- an LFO wired into
    // another's rate is a pass-through, and offsetting it by nothing silences
    // it (which is what happened to obsidian-5's second LFO)
    const e = await load(stored({}, false), {ext: true})

    same('with no depth, the mode is left alone',
      [facePort(e).mod, facePort(e).modMode], [undefined, undefined])

    // Raw: the wire passes THROUGH, clamped to the range -- its own units, not
    // a position on the port's travel.  A pad held at 1 is one Hz, which is
    // why raw is the wrong thing to fall into on a knob (see
    // portConfig.modModeOf).
    check('  so the wire still passes through it',
      Math.abs(heard(e) - 1) < 1e-3, `${heard(e)}`)
  }

  {
    // A depth on a leaf the compound DRIVES is the compound's own modulation,
    // and moving it to the face is what the port in front exists to prevent
    const e = await load(stored({mod: 0.2, modMode: 'offset'}, true),
      {ext: true})

    same('a driven leaf keeps its depth',
      leafPort(e).mod, 0.2)
    same('  and the face port takes none of it',
      [facePort(e).mod, facePort(e).modMode], [undefined, undefined])
  }
}


console.log('\nand every key an instance owns stays on the face port')
{
  // What a stop and play, an undo or a reload rebuilds from.  A key dropped
  // here comes back as a port in a mode the UI is not showing -- which is what
  // the library boundary did with `mod` before this (see portConfig.OWNED)
  const {OWNED} = await import(join(WORK, 'engine/portConfig.js'))
  const face = {value: 800, mod: 0.3, modMode: 'scale',
    midi: {id: 'dev-0-7', mode: 'abs', sens: 0.0025},
    pad:  {id: 'pad-ax-0', mode: 'bi'}}

  const e = await load(box({el: {min: 100, max: 2000},
    leaf: {mod: 0.1, modMode: 'offset'}}), {face})

  same('all of them', OWNED.map(k => JSON.stringify(facePort(e)[k])),
    OWNED.map(k => JSON.stringify(face[k])))

  // ...and a wire onto it finds them there: the layer carries this object
  // rather than a copy of it, so the DSP reads its depth from where the UI
  // wrote it (see AudioGraph._faceEdges)
  e.graph.command('add-comp', {id: 'a', config:
    {type: 'XYPad', x: 0, y: 6, inputs: {x: {value: 1}}}})
  e.graph.command('add-con', con('a', 'x', 'v', 'freq'))

  check('the layer over the leaf carries that same object',
    layerOf(e)?.spec === facePort(e))
}


// Whether a face port owns what it holds is asked in three places -- the hoist
// publishing the face, the worker deciding what a wire onto it layers over, and
// a library instance deciding where its stored state belongs -- and they were
// one rule written three times over.  Two of them keeping an old answer is a
// port the DSP layers while the hoist republishes the leaf over it, which is
// silent and unfindable.  One rule now (CompoundMap.faceInput), and this is
// what says so, from the outside, over the shapes the answer turns on.
console.log('\nthe hoist, the worker and the library agree on what a face owns')
{
  const {default: libraries, expandRefs} =
    await import(join(WORK, 'engine/Libraries.js'))

  // Each shape as an ENTRY, so the library half is the real path: an instance
  // of a linked compound, with a value set on the face port under test.
  const entry = (el, inner) => ({
    type: 'compound', name: 'E', x: 0, y: 0,
    inputs: {p: {type: 'signal'}}, outputs: {}, state: {},
    ui: [{...el, input: 'p'}],
    data: {graph: {components: inner, connections: []}},
  })

  const knob = {type: 'FreqKnob', x: 0, y: 0, inputs: {freq: {value: 1000}}}

  const CASES = [
    // A control over a port with a position to carry: a port of its own
    ['a knob over a knob port', true,
      entry({ui: 'knob', ref: {id: 'k', port: 'freq'}}, {k: knob})],

    // A dot is a wire THROUGH the face, whatever is behind it -- or a signal
    // into it becomes a knob position and never reaches the leaf's own
    // modulation (see AudioGraph._faceEdges)
    ['a dot over the same port', false,
      entry({ui: 'port', ref: {id: 'k', port: 'freq'}}, {k: knob})],

    // An enum has no travel and no position: there is nothing for a port in
    // front of it to carry (see portConfig.knobPort)
    ['a knob over an enum', false,
      entry({ui: 'select', ref: {id: 'f', port: 'type'}},
        {f: {type: 'FilterSVF', x: 0, y: 0}})],

    // A port the entry never wrote down -- which is every port nobody has set.
    // Only the CLASS can answer for it, and the library half is the one that
    // has to ask (see CompoundMap.leafSpec)
    ['a knob over a port the entry never stored', true,
      entry({ui: 'knob', ref: {id: 'f', port: 'res'}},
        {f: {type: 'FilterSVF', x: 0, y: 0}})],

    // ...and through a nested face, where the answer is the LEAF's: a stored
    // inner face carries a type and what was set on it and nothing else
    ['a knob over a nested face knob', true,
      entry({ui: 'knob', ref: {id: 'in', port: 'p'}},
        {in: entry({ui: 'knob', ref: {id: 'k', port: 'freq'}}, {k: knob})})],
  ]

  for (const [what, own, cfg] of CASES) {
    libraries.add({library: 'agree', components: {E: cfg}})

    // The LIBRARY: an instance's value stays on the face where the port owns
    // what it holds, and is written down onto the leaf where it does not
    const inst = {type: 'compound', ref: {lib: 'agree', name: 'E'}, x: 3, y: 0,
      inputs: {p: {value: 700}}}
    expandRefs(inst)

    const kept = inst.inputs.p?.value == 700
    same(`${what}: the library keeps it on the face`, kept, own)

    // The WORKER: a layer over the leaf, once something is wired to it
    const e = new Engine({rate: 48000})
    await e.load({components: {v: inst,
      a: {type: 'XYPad', x: 0, y: 6, inputs: {x: {value: 1}}}},
    connections: [con('a', 'x', 'v', 'p')]})

    const at = e.graph.compounds.leafInputs('v', 'p')[0]

    same(`${what}: the worker layers a wire over it`,
      !!e.graph.components.get(at.id)?.layers(at.port), own)

    // The HOIST: a port of its own is its own OBJECT.  An alias publishes the
    // leaf's, which is what makes a value set inside the compound show on the
    // face with nothing to re-publish.
    const leaf = at && e.graph.components.get(at.id)?.config.inputs[at.port]
    same(`${what}: the hoist publishes it as its own`,
      e.graph.graph.components.v.inputs.p !== leaf, own)
  }
}


// The worker used to make a component per face knob, and it had no face, no
// category and nothing to set -- so it drew as an empty box in the palette and
// in the replace menu, which is fed by the same list (see App.componentTypes).
// A face knob is a layer on a wire now, so there is nothing to hide.
console.log('\nand the face makes no component anybody has to hide')
{
  const {default: Registry, placeableTypes} =
    await import(join(WORK, 'engine/ComponentRegistry.js'))

  const hidden = Object.keys(Registry)
    .filter(t => Registry[t]?.config?.internal)

  check('no class the engine makes for itself', !hidden.length, hidden.join(' '))
  check('...so every one of them is placeable',
    placeableTypes().length == Object.keys(Registry).length)
}


done('proxy')
