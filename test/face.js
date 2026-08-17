// What a compound publishes on its face.  Every element of every component
// answers to a name of its own in inputs/outputs/state, and for a compound what
// that name carries is hoisted from the leaf behind it -- so the UI addresses a
// compound exactly as it addresses a class component, and nothing outside the
// worker resolves a `ref`.
//
// Each step of that has its own store, and they have to agree: the element is
// created by one, published by another, edited from either side, saved by a
// third and put back by a fourth.  So this walks the whole round trip.
//
//   node test/face.js       (regenerate test/.work first: test/build.sh)
import {join} from 'path'
import {installGlobals, Engine, WORK} from './harness.js'
import {elConfig, elData, elPort, elCompID}
  from '../src/components/uiElement.js'

const w = p => join(WORK, p)
const {faceElement, normalizeCompound} =
  await import(w('engine/Compound.js'))
const {faceStrip, hoistConfig} = await import(w('engine/CompoundMap.js'))
const {default: Patch}         = await import(w('engine/Patch.js'))
const {default: libraries, expandRefs, refConfig}
  = await import(w('engine/Libraries.js'))

await installGlobals()

let failed = 0

const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}` +
    (detail ? '   ' + detail : ''))
}

const eq = (name, got, want) =>
  check(name, got === want, got === want ? '' : `${want} -> ${got}`)


// The Wavetable's own face element, as its class declares it
const WT_EL = {state: 'wave', ui: 'wavetable', media: ['wavetable'],
  l: 0, t: 0, w: 4, h: 1.6}

const PWM = {src: 'user://wavetables/PWM.wav', name: 'PWM', frameSize: 2048}

const newCompound = data => ({
  type: 'compound', name: 'WT Osc', width: 4, height: 3,
  inputs: {}, outputs: {}, state: {}, ui: [],
  data: {graph: {components: {
    wt: {type: 'Wavetable', x: 0, y: 0, data: {...data}},
  }, connections: []}},
})


// Drop the leaf's wavetable view and its index knob onto the face, the way
// FaceEditor does it
const buildFace = compound => {
  for (const [el, pos] of [
    [{id: 'wt', port: 'wave',  kind: 'control', ui: WT_EL, w: 180, h: 140},
      {x: 0, y: 0}],
    [{id: 'wt', port: 'index', kind: 'control', type: 'signal',
      ui: {input: 'index', ui: 'knob'}, w: 40, h: 40}, {x: 0, y: 150}],
  ]) Patch.apply(compound, faceElement(compound, el, pos).patch)

  return compound
}


// ---- 1. the element is named where it is created --------------------------
const local = buildFace(newCompound(PWM))
const [wave, index] = local.ui

eq('faceElement names a state view',   wave.state, 'wave')
eq('  and declares it on the face',    typeof local.state.wave, 'object')
eq('faceElement names a control',      index.input, 'index')
eq('  and declares its type',          local.inputs.index.type, 'signal')
eq('both keep the inner endpoint',     wave.ref.id + '.' + wave.ref.port,
  'wt.wave')


// ---- 2. the worker publishes the face from the leaf -----------------------
const load = async config => {
  const e = new Engine()
  await e.load({components: {wtc: JSON.parse(JSON.stringify(config))},
    connections: []})
  return e
}

const e    = await load(local)
const comp = e.graph.graph.components.wtc
const leaf = comp.data.graph.components.wt

eq('hoist publishes the leaf table',   comp.state.wave.data.name, 'PWM')
check('  as the leaf\'s own bag',      comp.state.wave.data === leaf.data)
check('  with a live message index',
  Number.isInteger(comp.state.wave._index))
check('hoist publishes the leaf spec',
  comp.inputs.index === leaf.inputs.index)
eq('  so the control has a range',     comp.inputs.index.max,
  leaf.inputs.index.max)


// ---- 3. the UI resolves it with no knowledge of any of that ---------------
eq('elPort is the element name',       elPort(wave), 'wave')
eq('elCompID addresses the compound',  elCompID('wtc', ''), 'wtc')
check('elConfig finds the state bag',  elConfig(comp, wave) === comp.state.wave)
check('elData finds the table',        elData(comp, wave) === leaf.data)
check('elConfig finds the port',
  elConfig(comp, index) === comp.inputs.index)

// A class component answers the same calls -- its elements share its one bag
eq('elData on a class component',      elData(leaf, WT_EL), leaf.data)


// ---- 4. an edit from either side lands on one bag -------------------------
e.graph.command('edit',
  {id: 'wtc/wt', patch: [['set', ['data', 'name'], 'Basic']]})
eq('a leaf edit shows on the face',    comp.state.wave.data.name, 'Basic')

e.graph.command('edit',
  {id: 'wtc', port: 'wave', patch: [['set', ['data', 'name'], 'Saw']]})
eq('a face edit reaches the leaf',     leaf.data.name, 'Saw')


// ---- 5. what is saved is the declaration, not the hoist -------------------
const saved = faceStrip(comp)

eq('a save drops the hoisted data',    Object.keys(saved.state.wave).length, 0)
eq('  and the hoisted spec',           Object.keys(saved.inputs.index).join(),
  'type')
eq('  keeping the internals',          saved.data.graph.components.wt.data.name,
  'Saw')

const reloaded = (await load(saved)).graph.graph.components.wtc
eq('a reload publishes it again',      reloaded.state.wave.data.name, 'Saw')


// ---- 6. a preview renders from the config alone ---------------------------
const preview = hoistConfig(JSON.parse(JSON.stringify(faceStrip(local))))
eq('hoistConfig publishes the face',   preview.state.wave.data.name, 'PWM')
eq('  and the port spec',              preview.inputs.index.type, 'signal')


// ---- 7. published to a library, then instanced ----------------------------
libraries.store = () => {}          // no IndexedDB here
libraries.libs  = {mine: {name: 'mine', components: {}}}
libraries.publish('mine', 'WT Osc', local)

const entry = libraries.libs.mine.components['WT Osc']
eq('an entry stores no hoisted data',  Object.keys(entry.state.wave).length, 0)

const instance = comp => {
  expandRefs(comp)
  normalizeCompound(comp)           // as ComponentGraph.addComponent does
  return comp
}

const inst = instance({type: 'compound', ref: {lib: 'mine', name: 'WT Osc'},
  x: 1, y: 1})
const instComp = (await load(inst)).graph.graph.components.wtc

eq('an instance publishes the entry',  instComp.state.wave.data.name, 'PWM')

// Pick another table on the instance's face, save the project, load it again
instComp.state.wave.data = {...instComp.state.wave.data, name: 'Reso',
  src: 'user://wavetables/Reso.wav'}

const stored = JSON.parse(JSON.stringify(refConfig(instComp)))
eq('the project stores the pick',      stored.state.wave.data.name, 'Reso')

const back = (await load(instance(stored))).graph.graph.components.wtc
eq('a reload keeps the pick',          back.state.wave.data.name, 'Reso')
eq('  and pushes it to the leaf',      back.data.graph.components.wt.data.name,
  'Reso')


// ---- 8. an entry written before elements had names ------------------------
const legacy = JSON.parse(JSON.stringify(entry))
for (const el of legacy.ui) delete el.state       // as faceElement once left it
legacy.state = {}

libraries.libs.mine.components['Old Osc'] = legacy

const old = instance({type: 'compound', ref: {lib: 'mine', name: 'Old Osc'},
  state: {wave: {data: {src: 'user://wavetables/Reso.wav', name: 'Reso'}}}})
const oldComp = (await load(old)).graph.graph.components.wtc

eq('a legacy entry is named on load',  oldComp.ui[0].state, 'wave')
eq('  and keeps the instance pick',    oldComp.state.wave.data.name, 'Reso')

// ---- 9. one media holder per bag, addressed by the face -------------------
// The face name is what the UI auditions and reverts through, so that has to be
// the key the resolver tracks the table under -- not the leaf's path as well.
const {default: resolveMedia} = await import(w('engine/MediaResolve.js'))

const sent = []
const fake = {previewEdit: (id, patch, port) => sent.push(`${id}.${port}`)}
const heldBy = new Map()
const log = console.log
console.log = () => {}                       // the decode has no files here
await resolveMedia({components: {wtc: comp}, connections: []}, fake, '', heldBy)
console.log = log

eq('one request for one table',        sent.length, 1)
eq('  addressed by face name',         sent[0], 'wtc.wave')
check('  and tracked under it',        heldBy.has('wtc.wave'))
check('  not under the leaf path',     !heldBy.has('wtc/wt'))

// ---- 10. re-pointing an element re-publishes, on both sides ---------------
// The endpoint an element maps to is editable (FaceEditor's target list), and
// what it publishes has to follow -- in the worker, and in the UI's own copy
// before the echo of the edit comes back.
const {default: CompGraphHistory} =
  await import(w('engine/CompGraphHistory.js'))

const RESO = {src: 'user://wavetables/Reso.wav', name: 'Reso', frameSize: 2048}
const two  = buildFace(newCompound(PWM))
two.data.graph.components.wt2 = {type: 'Wavetable', x: 2, y: 0, data: {...RESO}}

const repoint = {id: 'wtc',
  patch:   [['set', ['ui', 0, 'ref'], {id: 'wt2', port: 'wave'}]],
  inverse: [['set', ['ui', 0, 'ref'], {id: 'wt', port: 'wave'}]]}

const worker = await load(two)
worker.graph.command('edit', repoint)
eq('the worker re-publishes',
  worker.graph.graph.components.wtc.state.wave.data.name, 'Reso')

const ui = new CompGraphHistory()
ui.command('add-comp', {id: 'wtc', config: hoistConfig(two, 'wtc')})
ui.command('edit', repoint)
eq('the UI re-publishes',
  ui.graph.components.wtc.state.wave.data.name, 'Reso')

// ---- 11. the face says what each element is -------------------------------
// Saving an element's contents to the library goes by its kind (see
// mediaSave.SAVABLE), which for a face element is the leaf's, not 'compound'.
eq('the face publishes the kind',      comp.state.wave.type, 'Wavetable')
eq('  even with none in reach',        instComp.state.wave.type, 'Wavetable')

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed')
process.exit(failed ? 1 : 0)
