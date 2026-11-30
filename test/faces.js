// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Where a component's face comes from, in order: the file that designs it, the
// `ui` the class declares, and -- with neither -- what autoFace makes of the
// ports and state the class does declare.
//
// The file is what lets a layout be dragged instead of edited (see
// components/FaceEditor.vue), and the automatic answer is what keeps writing
// one optional: a class gains a port and the port arrives with a control on it,
// with nobody having to reopen the editor.
//
//   node test/faces.js      (regenerate test/.work first: test/build.sh)
import {join} from 'path'
import {WORK} from './lib/harness.js'
import {check, done} from './lib/check.js'

const w = p => join(WORK, p)

// Registered BEFORE anything pulls in faces.js, which reads this list once, at
// its own first import -- which is the whole of how a face file is picked up
const {default: FILES} = await import(w('engine/faceFiles.js'))

const DESIGNED = {
  width: 5, height: 4,
  ui: [{input: 'freq', ui: 'fader', l: 1, t: 1, w: 2, h: 2}],
}

FILES['../faces/FilterSVF.json'] = DESIGNED

const {buildFace, configFor, faceFile, designed, faceOf} =
  await import(w('engine/faces.js'))
const {autoFace}        = await import(w('engine/autoFace.js'))
const {clampSize}       = await import(w('engine/grow.js'))
const {default: AudioComponent} = await import(w('engine/AudioComponent.js'))
const {default: ComponentRegistry} = await import(w('engine/ComponentRegistry.js'))

const eq = (name, got, want) =>
  check(name, got === want, got === want ? '' : `${want} -> ${got}`)


// ---- a file wins over what the class declares ----------------------------
{
  eq('the file is found by class name', faceFile('FilterSVF'), DESIGNED)
  check('and it is listed as designed', designed().includes('FilterSVF'))

  const cfg = configFor('FilterSVF')

  eq('the file replaces it', cfg.ui.filter(u => u.ui != 'port').length, 1)
  eq('  with what the file holds', cfg.ui[0].ui, 'fader')

  // A face is laid out AT a size: the same elements in a smaller box are a
  // different layout, so the size comes with the file
  eq('the size comes with it',  cfg.layout.width,  5)
  eq('  on both axes',          cfg.layout.height, 4)

  // Every port still gets its dot, wherever the rest of the face came from
  check('ports the file does not place are still placed',
    cfg.ui.some(u => u.ui == 'port' && u.output))

  // The file is a module singleton and a config is written on -- facePorts
  // pushes the missing port elements straight into it
  cfg.ui[0].l = 99
  eq('a component gets a copy of it, not the file itself', DESIGNED.ui[0].l, 1)
  eq('  so the next one is laid out the same',
    configFor('FilterSVF').ui[0].l, 1)
}


// ---- nothing designed, nothing declared ----------------------------------
{
  // What a class says it has, with no `ui` anywhere
  const config = {
    layout: {width: 3, height: 1},
    state:  {vis: {ui: 'sigplot', h: 1}, quiet: {}},
    inputs: {
      audio: {type: 'audio'},                          // a port, nothing to set
      gate:  {type: 'signal'},                         // ...and so is this
      freq:  {type: 'signal', min: 20, max: 2000, default: 440},
      mode:  {type: 'enum', choices: ['a', 'b']},
      depth: {type: 'scalar'},
    },
  }

  const ui = autoFace(config)
  const at = name => ui.find(u => u.input == name || u.state == name)

  check('a view goes across the top',
    at('vis').l == 0 && at('vis').r == 0 && at('vis').t == 0)
  check('a state entry naming no view is left out', !at('quiet'))

  check('an audio input gets no control', !at('audio'))
  check('a bare signal gets none either', !at('gate'))
  eq('a port with a range gets a knob',   at('freq').ui,  'knob')
  eq('a scalar gets one too',             at('depth').ui, 'knob')
  eq('an enum gets a picker',             at('mode').ui,  'select')

  check('the controls sit under the view', at('freq').t >= 1)

  // The flow wraps rather than running off the side, and the box grows to hold
  // what the flow needed
  check('nothing hangs outside the width',
    ui.every(u => u.r != undefined ||
      u.l + u.w <= config.layout.width + 0.001))
  check('the component grew to fit its own face', 1 < config.layout.height)

  // A second control is beside the first while there is room for it
  const conf2 = {layout: {width: 3, height: 1}, inputs: {
    a: {type: 'scalar'}, b: {type: 'scalar'}, c: {type: 'scalar'}}}
  const row = autoFace(conf2)
  check('controls fill a row before starting another',
    row[0].t == row[1].t && row[1].t == row[2].t)

  const conf3 = {layout: {width: 1, height: 1}, inputs: {
    a: {type: 'scalar'}, b: {type: 'scalar'}}}
  const wrap = autoFace(conf3)
  check('and wrap when the row is full', wrap[0].t < wrap[1].t)
}


// ---- a resize range that names nothing -----------------------------------
//
// The face editor writes a range for a face that may be resized, and a corner
// it does not name is NO LIMIT that way.  Destructuring the four and clamping
// with them turned a range of `{}` into a size of NaN -- a component drawn as
// nothing, which took the whole layout with it and survived a reload, since
// the range was in the face file by then.
{
  const size = (r, w, h) => {
    const got = clampSize(r, w, h)
    return `${got.width}x${got.height}`
  }

  eq('a range with no corners holds nothing back', size({}, 3, 2), '3x2')
  eq('and neither does no range at all', size(undefined, 3, 2), '3x2')
  eq('a floor alone raises',   size({minX: 5}, 3, 2), '5x2')
  eq('a ceiling alone lowers', size({maxY: 1}, 3, 2), '3x1')
  eq('the pair hold it between them', size({minX: 2, maxX: 4}, 9, 2), '4x2')

  // Whatever it is asked, it answers a size a component can be drawn at
  eq('never smaller than one cell', size({}, 0, -3), '1x1')
  eq('a size that is not a number takes the floor',
    size({minX: 2}, NaN, undefined), '2x1')
  eq('a corner that is not a number says nothing',
    size({minX: 'x', maxY: null}, 3, 2), '3x2')
  eq('and ends that cross give the floor', size({minX: 4, maxX: 2}, 3, 3), '4x3')
}


// ---- what autoFace must NOT touch ----------------------------------------
{
  // A grown component's face is its strips, laid out from the strip index by
  // the class -- and, on a Lanes, what it placed itself for its own inputs (the
  // play select and the two ports).  There is nothing to make up for it.
  {
    const type = 'Lanes'

    check(`${type} declares nothing but strips and its inputs`,
      faceOf(type).ui.every(el => el.input ||
        Object.values(el).some(v => typeof v == 'function')))

    // Every element is a strip's, a port's dot or one of those: nothing was
    // invented for the gap where a base face would have been
    const cfg = configFor(type)
    check(`  and none is invented for it`,
      cfg.ui.length && cfg.ui.every(el => el.grow != undefined ||
        el.ui == 'port' || faceOf(type).ui.some(d => d.input && d.input == el.input)))
  }

  // A class that declares one keeps exactly it, with the ports it did not place
  // added under it (see portConfig.facePorts)
  const own  = faceOf('Compressor').ui
  const kept = configFor('Compressor')
  eq('a declared face is left alone',
    JSON.stringify(kept.ui.slice(0, own.length)), JSON.stringify(own))
}

// ---- a compound's internals ----------------------------------------------
//
// They never arrive through an addComponent of their own: they come nested
// inside the compound, and the mirror holds them where they lie.  With no face
// laid out for them the editor drew blank components -- and with no port
// elements on those, no wire had anywhere to land either (Joseph, 2026-09-06).
{
  const {default: CompGraphHistory} =
    await import(w('engine/CompGraphHistory.js'))
  const {buildConfig} = await import(w('engine/strips.js'))

  // As the WORKER leaves them: schema, no face.  AudioGraph rebuilds each inner
  // config in place and it rides back in the compound's own add-comp echo.
  const leaf = (type, x) => ({...buildConfig(type, undefined), x, y: 0})

  const inner = {osc: leaf('PhaseGen', 0), flt: leaf('FilterSVF', 4)}
  const compound = {
    type: 'compound', name: 'Voice', cat: 'utility', width: 3, height: 2,
    inputs: {}, outputs: {}, ui: [],
    data: {graph: {components: inner, connections: [
      {srcID: 'osc', srcPort: 'phase', dstID: 'flt', dstPort: 'audio'}]}},
  }

  check('a leaf arrives with no face at all',
    Object.values(inner).every(c => c.ui === undefined))

  const g = new CompGraphHistory()
  g.command('add-comp', {id: 'c', config: compound})

  const held = Object.values(g.graph.components.c.data.graph.components)

  check('adding the compound lays one out for every leaf',
    held.every(c => c.ui?.length), held.map(c => c.ui?.length).join(', '))
  check('...with a dot for every port, or a wire lands nowhere',
    held.every(c => Object.keys(c.inputs).every(p =>
      c.ui.some(e => e.input == p)) && Object.keys(c.outputs).every(p =>
      c.ui.some(e => e.output == p))))

  // Compounds nest, so the walk does
  const outer = {...compound, name: 'Outer', data: {...compound.data,
    graph: {components: {v: JSON.parse(JSON.stringify(compound))},
      connections: []}}}

  const g2 = new CompGraphHistory()
  g2.command('add-comp', {id: 'o', config: outer})

  check('and it reaches a compound inside a compound',
    Object.values(g2.graph.components.o.data.graph.components.v
      .data.graph.components).every(c => c.ui?.length))
}


// ---- what crosses to the audio thread -------------------------------------
//
// A class component's face does not: it draws nothing over there, and a copy on
// that side is a second answer to a question this one has settled.  But the
// worker ECHOES what it was sent and the UI adopts the echo, so everything
// dropped has to be laid on again as it lands -- which is exactly the pair this
// checks (see AudioEngine.schemaOnly, CompGraphHistory.onAddComponent).
{
  const {schemaOnly} = await import(w('engine/faces.js'))
  const {default: CompGraphHistory} =
    await import(w('engine/CompGraphHistory.js'))

  for (const type of ['FilterSVF', 'Console', 'Lanes', 'MixPan', 'Node']) {
    const was  = configFor(type)
    const sent = schemaOnly(JSON.parse(JSON.stringify(was)))

    check(`${type}: its face does not cross`,
      ['ui', 'face', 'resize', 'cat', 'controls', 'layout']
        .every(k => sent[k] === undefined))
    check(`  ...and its ports do`,
      JSON.stringify(sent.inputs) == JSON.stringify(was.inputs) &&
      JSON.stringify(sent.outputs) == JSON.stringify(was.outputs))
    check(`  ...and its data does`,
      JSON.stringify(sent.data) == JSON.stringify(was.data))

    // Where it SITS does not, and that is the point: the audio thread draws
    // nothing and measures nothing, so it is handed back on this side as the
    // echo lands (see App.keepLayout, engine/layout.js)
    check(`  ...while its box stays here`, sent.layout === undefined)

    // The echo, adopted: laying the face on again has to give back what the
    // component left with, or a loaded project draws blank
    const back = new CompGraphHistory()
    back.command('add-comp', {id: 'c', config: sent})
    const got = back.graph.components.c

    for (const key of ['ui', 'cat', 'controls', 'resize'])
      check(`  ${key} comes back`,
        JSON.stringify(got[key]) == JSON.stringify(was[key]),
        `${JSON.stringify(was[key])?.slice(0, 60)} -> ${
          JSON.stringify(got[key])?.slice(0, 60)}`)

    // ...and the box with it, from the FACE -- which is the right answer for a
    // component the worker made on its own.  The one the user dragged is
    // handed back by the sender instead (see App.keepLayout).
    const box = at => ['x', 'y', 'width', 'height'].map(k => at[k]).join()
    check(`  and its box is its face's again`,
      box(got.layout) == box(was.layout),
      `${box(was.layout)} -> ${box(got.layout)}`)
  }

  // A COMPOUND's face is the project's, stored rather than declared, so there
  // is nothing to lay it out again from and it has to travel
  const comp = {type: 'compound', name: 'C', cat: 'utility',
    layout: {x: 0, y: 0, width: 2, height: 2},
    inputs: {}, outputs: {}, state: {},
    ui: [{ui: 'knob', input: 'x'}],
    data: {graph: {components: {f: configFor('FilterSVF')}, connections: []}}}

  const sent = schemaOnly(JSON.parse(JSON.stringify(comp)))
  check('a compound keeps the face it carries',
    JSON.stringify(sent.ui) == JSON.stringify(comp.ui) && sent.cat == 'utility')
  check('...and its leaves are stripped like any other',
    sent.data.graph.components.f.ui === undefined)
}


// ---- a component with no size of its own --------------------------------
//
// Which is not a rare case: `upgrade.retire` drops the old class's size, so
// every replaced component arrives without one.  The size was defaulted in the
// SCHEMA (`portConfig.normalizeConfig`, 3x2), where there are no faces to ask
// -- so an upgraded component came back in the generic box whatever its face
// said, and nothing downstream could tell an invented size from an authored
// one.  It is the face that answers now (see faces.buildFace).
{
  const {buildConfig} = await import(w('engine/strips.js'))

  const sized = (type, data) => {
    const config = buildConfig(type, data)
    buildFace(type, config)
    return `${config.layout.width}x${config.layout.height}`
  }

  eq('a designed face gives its size to a config with none',
    sized('FilterSVF'), '5x4')

  // ...and only where there is none, for a class that can be DRAGGED: that
  // size is the instance's and a load must not undo it
  const held = buildConfig('Curve')
  held.layout = {width: 7, height: 3}
  buildFace('Curve', held)
  eq('a resizable class keeps a stored size',
    `${held.layout.width}x${held.layout.height}`, '7x3')

  // One with no resize range has no grip, so nothing on the grid can have set a
  // size and a stored one is always stale -- a face laid out again since the
  // file was written, or a graph built by hand.  The migration wrote every Note
  // Split it inserted at 1x2 and the face says 1x1.
  const stale = buildConfig('FilterSVF')
  stale.layout = {width: 7, height: 3}
  buildFace('FilterSVF', stale)
  eq('...and one that cannot be resized takes the face\'s back',
    `${stale.layout.width}x${stale.layout.height}`, '5x4')

  // A grown component takes the face's width and the COUNT's height, which is
  // the case that found this: a four-channel Mix Pan upgraded from Mix Pan 4
  eq('a grown one takes its height from the strip count',
    sized('MixPan', {strips: 4}), '2x4')

  // With no face at all there is nothing to ask, and the generic box stands.
  // Every shipped class designs one, so this is a class part way through being
  // written -- which is the only reason the fallback is still here.
  const bare = {type: 'Undesigned', inputs: {in: {type: 'audio'}},
    outputs: {}, state: {}}
  buildFace('Undesigned', bare)
  eq('a class that designs no face still gets a box',
    `${bare.layout.width}x${bare.layout.height}`, '3x2')

  // The invariant behind all of it: a component coming back is the size the
  // same component would be if it were made now
  let differ = 0
  for (const type of Object.keys(ComponentRegistry))
    try {
      const fresh = configFor(type)
      if (sized(type) != `${fresh.layout.width}x${fresh.layout.height}`) differ++
    } catch {}     // a class that cannot be built at all is faces.js's problem

  eq('every class loads at the size it is made at', differ, 0)
}


done('faces')
