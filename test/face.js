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
import {installGlobals, Engine, WORK} from './lib/harness.js'
import {check, done} from './lib/check.js'

const w = p => join(WORK, p)
// From the mirror, not from src: it reaches into the engine, and that half only
// imports outside a browser through the stand-ins build.sh puts there
const {elConfig, elData, elPort, elCompID, elHelp, elLeaf, elSpec,
  specChoices, elValue, elDataPath} = await import(w('components/uiElement.js'))
const {faceElement, faceElements, faceRemove, normalizeCompound, faceDecoration,
  faceReorder, faceClassElement, faceBind, faceBindName, faceTaken, elBinds,
  tintStyle, tintOf, elDir, srcDir, refKey, elRefs}
  = await import(w('engine/Compound.js'))
const {faceStrip, hoistConfig} = await import(w('engine/CompoundMap.js'))
const {configFor}              = await import(w('engine/faces.js'))
const {default: Patch}         = await import(w('engine/Patch.js'))
const {default: libraries, expandRefs, refConfig}
  = await import(w('engine/Libraries.js'))
const {OWNED}                  = await import(w('engine/portConfig.js'))

await installGlobals()

// What the face PUBLISHES, as against what it declares.  The hoist owns `pub`
// and rebuilds it wholesale; `state` is the element names alone, plus whatever a
// linked instance set on them (see CompoundMap.pubState, docs/Compound_Config.md)
const pub = comp => comp.pub?.state ?? comp.state


const eq = (name, got, want) =>
  check(name, got === want, got === want ? '' : `${want} -> ${got}`)


// The Wavetable's own face element, as its class declares it
const WT_EL = {state: 'wave', ui: 'wavetable', media: ['wavetable'],
  l: 0, t: 0, w: 4, h: 1.6}

// A Wavetable's tables are banks (see audio/Wavetable.js); one here
const bank = table => ({banks: [table], bank: 0})
const PWM  = bank({src: 'user://wavetables/PWM.wav', name: 'PWM', frameSize: 2048})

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

eq('hoist publishes the leaf table',   pub(comp).wave.data.banks[0].name, 'PWM')
check('  as the leaf\'s own bag',      pub(comp).wave.data === leaf.data)
check('  with a live message index',
  Number.isInteger(pub(comp).wave._index))
// A CONTROL on the face is a port of its own, so the hoist does not publish
// the leaf's object over it: it mirrors the leaf's travel into the face's own
// (see portConfig.facePort, CompoundMap.faceInput)
check('hoist keeps the face\'s own port for a control',
  comp.inputs.index !== leaf.inputs.index)
eq('  mirroring the leaf\'s range',   comp.inputs.index.max,
  leaf.inputs.index.max)
eq('  and where the knob stands',      comp.inputs.index.value,
  leaf.inputs.index.value)


// ---- 3. the UI resolves it with no knowledge of any of that ---------------
eq('elPort is the element name',       elPort(wave), 'wave')
eq('elCompID addresses the compound',  elCompID('wtc', ''), 'wtc')
check('elConfig finds the state bag',  elConfig(comp, wave) === pub(comp).wave)
check('elData finds the table',        elData(comp, wave) === leaf.data)
check('elConfig finds the port',
  elConfig(comp, index) === comp.inputs.index)

// A class component answers the same calls -- its elements share its one bag
eq('elData on a class component',      elData(leaf, WT_EL), leaf.data)


// ---- 4. an edit from either side lands on one bag -------------------------
e.graph.command('edit',
  {id: 'wtc/wt', patch: [['set', ['data', 'banks', 0, 'name'], 'Basic']]})
eq('a leaf edit shows on the face',    pub(comp).wave.data.banks[0].name, 'Basic')

e.graph.command('edit',
  {id: 'wtc', port: 'wave', patch: [['set', ['data', 'banks', 0, 'name'], 'Saw']]})
eq('a face edit reaches the leaf',     leaf.data.banks[0].name, 'Saw')


// ---- 5. what is saved is the declaration, not the hoist -------------------
// ...plus what a port OWNS.  A face port the compound also drives from inside
// is its own port with its own position, and there is no leaf to derive that
// from (see CompoundMap.faceInput).  The spec still goes: `min`, `scale`,
// `format` and the rest come back from the leaf on load.
const saved = faceStrip(comp)

eq('a save drops the hoisted data',    Object.keys(saved.state.wave).length, 0)
eq('  and the hoisted spec',
  Object.keys(saved.inputs.index).filter(k => k != 'value').join(), 'type')
check('  keeping what the port owns',  saved.inputs.index.value != undefined)
eq('  keeping the internals',          saved.data.graph.components.wt.data.banks[0].name,
  'Saw')

const reloaded = (await load(saved)).graph.graph.components.wtc
eq('a reload publishes it again',      pub(reloaded).wave.data.banks[0].name, 'Saw')


// ---- 6. a preview renders from the config alone ---------------------------
const preview = hoistConfig(JSON.parse(JSON.stringify(faceStrip(local))))
eq('hoistConfig publishes the face',   pub(preview).wave.data.banks[0].name, 'PWM')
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

eq('an instance publishes the entry',  pub(instComp).wave.data.banks[0].name, 'PWM')

// Pick another table on the instance's face, save the project, load it again
pub(instComp).wave.data = {...pub(instComp).wave.data,
  banks: [{name: 'Reso', src: 'user://wavetables/Reso.wav'}]}

const stored = JSON.parse(JSON.stringify(refConfig(instComp)))
eq('the project stores the pick',      stored.state.wave.data.banks[0].name, 'Reso')

const back = (await load(instance(stored))).graph.graph.components.wtc
eq('a reload keeps the pick',          pub(back).wave.data.banks[0].name, 'Reso')
eq('  and pushes it to the leaf',      back.data.graph.components.wt.data.banks[0].name,
  'Reso')


// ---- 7a. and everything a face PORT owns ---------------------------------
// A linked compound's face is its only store, so what a port owns has to cross
// the boundary whole -- the depth and its mode included, or the modulation
// comes back reading `raw` (see ui/modSpan.js, modModeOf).  Asserted against
// OWNED rather than key by key, so a key added there has to be carried too.
Object.assign(instComp.inputs.index, {      // as a set-value on the face does
  value: 0.25, mod: 0.5, modMode: 'offset',
  midi: {id: 'Launchkey-0-74', mode: 'abs', sens: 0.0025},
  pad:  {id: 'pad0-ax-1',      mode: 'rel', sens: 0.01},
})

const kept = JSON.parse(JSON.stringify(refConfig(instComp)))
eq('the project stores all a port owns',
  OWNED.filter(k => kept.inputs?.index?.[k] == undefined).join(), '')

const owned = (await load(instance(kept))).graph.graph.components.wtc
eq('a reload puts the depth back',      owned.inputs.index.mod, 0.5)
eq('  in the mode it was set in',       owned.inputs.index.modMode, 'offset')
// NOT pushed to the leaf.  The face port is the knob, and the leaf has a
// modulation of the entry author's that an instance's depth must not land on
// (see Libraries.pushDown, keepOnFace)
eq('  and leaves the leaf\'s own alone',
  owned.data.graph.components.wt.inputs.index.mod, undefined)
eq('  with the control mapping',        owned.inputs.index.midi.id,
  'Launchkey-0-74')


// ---- 8. an entry written before elements had names ------------------------
const legacy = JSON.parse(JSON.stringify(entry))
for (const el of legacy.ui) delete el.state       // as faceElement once left it
legacy.state = {}

libraries.libs.mine.components['Old Osc'] = legacy

const old = instance({type: 'compound', ref: {lib: 'mine', name: 'Old Osc'},
  state: {wave: {data: {src: 'user://wavetables/Reso.wav', name: 'Reso'}}}})
const oldComp = (await load(old)).graph.graph.components.wtc

eq('a legacy entry is named on load',  oldComp.ui[0].state, 'wave')
// ...from a project saved before banks, so the pick is merged onto the
// entry's banks as an old shape and upgraded there (see Libraries.pushData)
eq('  and keeps the instance pick',    pub(oldComp).wave.data.banks[0].name, 'Reso')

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


// ---- 9a. ...including a table buried inside a LINKED compound -------------
// A media reference is an instance setting like a knob position: stored on the
// instance and pushed down on expand (see Libraries.refConfig).  But a linked
// compound crosses to the UI as its face alone, and the resolver runs up there
// -- so a table held DEEPER than that face was never fetched, and the component
// played its default.  The same patch sounded one way linked and another
// imported, with every visible setting identical.
//
// App.command expands before sending, which is the one moment the whole tree is
// in reach; harvestMedia keeps what is buried so every later walk requests it.
const {harvestMedia, dropMedia} = await import(w('engine/MediaResolve.js'))
const {faceOnly: onlyFace}      = await import(w('engine/CompoundMap.js'))

// A compound holding the WT Osc entry, which is where the table now lives
libraries.libs.mine.components['Outer'] = {
  type: 'compound', name: 'Outer', width: 4, height: 3,
  inputs: {}, outputs: {}, state: {}, ui: [],       // no element for the table
  data: {graph: {components: {
    osc: {type: 'compound', ref: {lib: 'mine', name: 'WT Osc'}, x: 0, y: 0},
  }, connections: []}},
}

const holders = async cfg => {
  const got = []
  const held = new Map()
  const log2 = console.log
  console.log = () => {}
  await resolveMedia({components: {o: onlyFace(cfg)}, connections: []},
    {previewEdit: (id, _p, port) => got.push(port ? `${id}.${port}` : id)},
    '', held)
  console.log = log2
  return got
}

// Linked: App.command expands, harvests, and the worker echoes back the face
const linked = instance({type: 'compound', ref: {lib: 'mine', name: 'Outer'}})
dropMedia()
harvestMedia('o', linked)
const lHeld = await holders((await load(linked)).graph.graph.components.wtc)

eq('a table inside a linked compound is fetched', lHeld.length, 1)
eq('  addressed by the leaf it belongs to',       lHeld[0], 'o/osc/wt')

// Imported: the walk reaches the nested face on its own, and must not ALSO
// take the harvested copy -- that is the same table fetched and sent twice
const imp = instance({type: 'compound', ref: {lib: 'mine', name: 'Outer'}})
delete imp.ref
dropMedia()
harvestMedia('o', imp)
const iHeld = await holders((await load(imp)).graph.graph.components.wtc)

eq('an imported one is fetched once, not twice', iHeld.length, 1)
eq('  addressed by the face that publishes it',  iHeld[0], 'o/osc.wave')
dropMedia()

// ---- 10. re-pointing an element re-publishes, on both sides ---------------
// The endpoint an element maps to is editable (FaceEditor's target list), and
// what it publishes has to follow -- in the worker, and in the UI's own copy
// before the echo of the edit comes back.
const {default: CompGraphHistory} =
  await import(w('engine/CompGraphHistory.js'))

const RESO = bank({src: 'user://wavetables/Reso.wav', name: 'Reso',
  frameSize: 2048})
const two  = buildFace(newCompound(PWM))
two.data.graph.components.wt2 = {type: 'Wavetable', x: 2, y: 0, data: {...RESO}}

const repoint = {id: 'wtc',
  patch:   [['set', ['ui', 0, 'ref'], {id: 'wt2', port: 'wave'}]],
  inverse: [['set', ['ui', 0, 'ref'], {id: 'wt', port: 'wave'}]]}

const worker = await load(two)
worker.graph.command('edit', repoint)
eq('the worker re-publishes',
  pub(worker.graph.graph.components.wtc).wave.data.banks[0].name, 'Reso')

const ui = new CompGraphHistory()
ui.command('add-comp', {id: 'wtc', config: hoistConfig(two, 'wtc')})
ui.command('edit', repoint)
eq('the UI re-publishes',
  pub(ui.graph.components.wtc).wave.data.banks[0].name, 'Reso')

// ---- 11. the face says what each element is -------------------------------
// Saving an element's contents to the library goes by its kind (see
// mediaSave.SAVABLE), which for a face element is the leaf's, not 'compound'.
eq('the face publishes the kind',      pub(comp).wave.type, 'Wavetable')
eq('  even with none in reach',        pub(instComp).wave.type, 'Wavetable')


// ---- 12. an element over a LINKED compound --------------------------------
// A compound holding a linked one, with an element of the inner face dragged
// onto the outer.  The UI cannot see the leaf behind it, so resolution has to
// stop at the inner face -- which publishes exactly what a leaf does.  Both
// sides have to agree, or the knob draws from one and drives the other.
const outer = () => ({
  type: 'compound', name: 'Outer', width: 6, height: 4,
  inputs: {}, outputs: {}, state: {}, ui: [],
  data: {graph: {components: {
    wto: {type: 'compound', ref: {lib: 'mine', name: 'WT Osc'}, x: 1, y: 1},
  }, connections: []}},
})

// The face the UI holds for the inner compound: its own, with no internals
const {faceOnly} = await import(w('engine/CompoundMap.js'))
const wEngine    = await load(instance(outer()))
const wOuter     = wEngine.graph.graph.components.wtc
const echoed     = structuredClone(faceOnly(wOuter))

const uiOuter = new CompGraphHistory()
uiOuter.command('add-comp', {id: 'wtc', config: echoed})

check('the UI holds the inner face alone',
  !echoed.data.graph.components.wto.data)

// Drag its index knob and its wavetable view onto the outer face
for (const [port, w, h] of [['index', 40, 40], ['wave', 180, 140]]) {
  const inner = echoed.data.graph.components.wto
  const el    = {id: 'wto', port, kind: 'control', w, h,
    type: inner.inputs?.[port]?.type,
    ui:   inner.ui.find(u => (u.input ?? u.state) == port && u.ui != 'port')}

  for (const [g, cfg] of [[uiOuter, uiOuter.graph.components.wtc],
    [wEngine.graph, wOuter]]) {
    const {patch, inverse, desc} = faceElement(cfg, el, {x: 10, y: 10})
    g.command('edit', {id: 'wtc', patch, inverse, desc})
  }
}

const uiIn = uiOuter.graph.components.wtc.inputs.index
eq('the outer face inherits the range',    uiIn.max, 1)
eq('  and the format',                     uiIn.format, 'percent')
// A face control is a port, so it has a message index of its OWN rather than
// borrowing the leaf's -- which is what keeps the UI addressing the same port
// whatever else changes (see AudioGraph._mapFace).  The WORKER hands it
// out, and a config hoisted here has none until the echo brings it: a face
// edit applied on this side keeps whatever the port already had, and a
// preview subscribes to nothing (see CompoundMap.hoistConfig).
const wLeaf = wEngine.graph.components.get('wtc/wto/wt').config.inputs.index
check('the worker gives the face port an index of its own',
  Number.isInteger(wOuter.inputs.index._index) &&
  wOuter.inputs.index._index != wLeaf._index)
eq('  and a local hoist keeps one it is given',
  hoistConfig({...uiOuter.graph.components.wtc,
    inputs: {...uiOuter.graph.components.wtc.inputs,
      index: {...uiIn, _index: 99}}}).inputs.index._index, 99)

eq('a view over it publishes the kind',
  pub(uiOuter.graph.components.wtc).wave.type, 'Wavetable')
eq('  and the bag it draws',
  pub(uiOuter.graph.components.wtc).wave.data.banks[0].name,
  pub(wOuter).wave.data.banks[0].name)

// An edit through the outer face has to land where the instance stores it: the
// inner face's own entry, which is what a save keeps (see refConfig)
uiOuter.command('edit', {id: 'wtc', port: 'wave',
  patch: [['set', ['data', 'banks', 0, 'name'], 'Reso']]})

eq('an edit reaches the instance store',
  refConfig(uiOuter.graph.components.wtc.data.graph.components.wto)
    .state.wave.data.banks[0].name, 'Reso')

// A value set on the outer face, two compounds above the leaf it drives.
//
// It is held on the face port it was set on -- that port IS the knob, with its
// own address and its own depth -- and WRITTEN onto the leaf, which is where
// the DSP reads it.  A knob nothing is modulating costs nothing more than that:
// the layer over the leaf appears when a wire does (see AudioGraph._seedFace,
// _faceEdges).
const leafIn = wEngine.graph.components.get('wtc/wto/wt').config.inputs.index

wEngine.graph.command('set-value',
  {id: 'wtc', port: 'index', key: 'value', end: 0.75})

eq('a value set on the outer face is held there',
  wOuter.inputs.index.value, 0.75)
eq('  and crosses both faces to the leaf', leafIn.value, 0.75)
check('  with nothing layered over it',
  !wEngine.graph.components.get('wtc/wto/wt').layers('index'))

// Taking the element off again releases the mailbox it was given, and undo
// hands the port a new one.  The element's removal takes the input declaration
// with it, so the `_index` that releases it goes in the same patch -- and the
// registration used to outlive both, holding a closure over a config nothing
// read any more.  Undo is where that stopped being a leak and threw:
// "Message index in:compound-5.value6 already exists" (see
// AudioGraph._releaseFace, MsgIndexMap.add).
{
  const at   = wOuter.ui.findIndex(u => u.input == 'index')
  const gone = faceRemove(wOuter, [at])
  const was  = wOuter.inputs.index._index

  check('the face control has a mailbox to begin with', Number.isInteger(was))

  wEngine.graph.command('edit', {id: 'wtc', ...gone})
  check('taking the element off takes the port with it',
    !wOuter.inputs.index && !wEngine.msgIdx.get(was))

  // The throw was here
  wEngine.graph.command('edit',
    {id: 'wtc', patch: gone.inverse, inverse: gone.patch, desc: 'undo'})

  const back = wOuter.inputs.index?._index
  check('undo puts it back with a mailbox', Number.isInteger(back),
    `${back}`)
  eq('  and an index is stable for its key', back, was)
}

// ---- 13. a reference to a library that is not loaded ----------------------
// The component keeps its place and its reference, and says what it is missing,
// so what draws it can say so and loading the library brings it back.
const dangling = {type: 'compound', ref: {lib: 'gone', name: 'Nope'}, x: 1, y: 1}

check('an unresolved reference fails',   !expandRefs(dangling))
check('  and is marked as missing',      !!dangling._missing)
eq('  keeping what it points at',        dangling.ref.name, 'Nope')

// The mark has to survive the echo the UI draws from -- a linked compound goes
// up as its face alone
const echoFace = faceOnly({...dangling, _owner: {}})
check('  the mark reaches the UI',       !!echoFace._missing)
check('  the back-pointer does not',     !echoFace._owner)

// And the rest of the graph still loads around it
const around = await load({type: 'compound', ref: {lib: 'gone', name: 'Nope'}})
eq('a dangling link loads as an empty compound',
  Object.keys(around.graph.graph.components).length, 1)


// ---- 14. a view bound to nothing ------------------------------------------
// Some class views name no port at all: they draw the component's whole data
// bag (see elData).  Dragged onto a face there is no port to name the element
// after, and a name it must have -- one that came out `undefined` left an
// element the UI could not address and a source that read "cm.undefined".
{
  const CG_EL = {ui: 'chordgrid', l: 0, t: 0, r: 0, b: 0}   // ChordMaker's own

  const c = {
    type: 'compound', name: 'Chords', width: 4, height: 2,
    inputs: {}, outputs: {}, state: {}, ui: [],
    data: {graph: {components: {cm: {type: 'ChordMaker', x: 0, y: 0}},
      connections: []}},
  }

  // What UIView hands over: elPort of that element is undefined
  Patch.apply(c, faceElement(c,
    {id: 'cm', port: undefined, kind: 'control', ui: CG_EL, w: 200, h: 120},
    {x: 0, y: 0}).patch)

  const el = c.ui[0]
  eq('an unbound view is named after its component', el.state, 'cm')
  eq('  and declared on the face',      typeof c.state.cm, 'object')
  check('  its ref names the component alone', !elRefs(el)[0].port)
  eq('  which is how it reads',        refKey(elRefs(el)[0]), 'cm')

  const ce = (await load(c)).graph.graph.components.wtc
  check('the hoist publishes the leaf bag',
    pub(ce).cm.data === ce.data.graph.components.cm.data)
  eq('  under the leaf kind',          pub(ce).cm.type, 'ChordMaker')

  // A save keeps the name alone; the load has to leave it there.  The rule that
  // dropped it took every portless ref for the old undefined-named ones.
  const round = faceStrip(ce)
  normalizeCompound(round)
  eq('a round trip keeps the name',    round.ui[0].state, 'cm')
  eq('  and does not rename it',       Object.keys(round.state).join(), 'cm')

  // A leftover `undefined` entry is still swept up
  const dirty = faceStrip(ce)
  dirty.state.undefined = {}
  normalizeCompound(dirty)
  eq('an undefined entry is dropped',  Object.keys(dirty.state).join(), 'cm')

  // An inner component's input and its output routinely share a name, so what
  // is "already on the face" is only the same endpoint in the same direction
  // (see FaceEditor.faceSources)
  for (const [port, out] of [['freq', false], ['freq', true]])
    Patch.apply(c, faceElement(c, {id: 'cm', port, kind: 'port', out,
      type: 'signal'}, {x: 0, y: 0}).patch)

  const key = u => `${elDir(u)}:${refKey(elRefs(u)[0])}`
  eq('an inner input and output are distinct sources',
    new Set(c.ui.slice(1).map(key)).size, 2)
  eq('  named apart on the face',      `${c.ui[1].input},${c.ui[2].output}`,
    'freq,freq')
  eq('srcDir reads a source the same way',
    [srcDir({input: 'freq'}, false), srcDir({output: 'freq'}, true),
      srcDir(CG_EL)].join(), 'input,output,state')

  // ...and a RENAME has to read them the same way as the drag that made them,
  // or a face the editor produced is one the editor refuses to reproduce: the
  // output could not be renamed onto a name the input side happened to hold.
  // `c.ui` is [state cm, input freq, output freq].
  const taken = (dir, skip) => [...faceTaken(c, dir, skip)].sort().join()
  eq('an output is only checked against outputs and state',
    taken('output', 2), 'cm')
  eq('  ...and an input against inputs and state',
    taken('input', 1), 'cm')
  eq('  so either may take the name the other holds',
    [taken('output', 2).includes('freq'),
      taken('input', 1).includes('freq')].join(), 'false,false')

  // A state name has no direction to be found by (see CompoundMap.resolveElement),
  // so it is the one that has to be clear of all three
  eq('a state name is checked against every one of them',
    taken('state', -1), 'cm,freq')
  eq('  but never against itself', taken('state', 0), 'freq')

  // Which is the same rule a port dot is named by when it is dragged in
  Patch.apply(c, faceElement(c, {id: 'cm', port: 'cm', kind: 'port', out: true,
    type: 'signal'}, {x: 0, y: 0}).patch)
  eq('a port dot named after a view steps around it',
    c.ui[c.ui.length - 1].output, 'cm2')
}


// ---- decorations: elements that bind nothing ------------------------------
// A panel behind a group and a heading over it are what say which controls
// belong together.  They carry no `ref`, which is the whole trick: naming and
// the hoist both key off one, so neither has to know they exist.  This checks
// that claim rather than assuming it.
{
  const c = buildFace(newCompound(PWM))
  const before = c.ui.length

  // A panel goes to the FRONT of the list, because a face draws in order and
  // the point of one is to sit behind what is already there
  const add = faceDecoration(c, 'panel', {x: 6, y: 6})
  Patch.apply(c, add.patch)

  eq('a panel inserts at the back of the draw order', add.index, 0)
  eq('  so it is the first element drawn', c.ui[0].ui, 'panel')
  eq('  and the others shifted along',     c.ui.length, before + 1)
  eq('  the wave view is where it was',    c.ui[1].state, 'wave')
  check('a panel binds nothing',
    !c.ui[0].ref && !c.ui[0].input && !c.ui[0].output && !c.ui[0].state)
  check('a tint sets fill and border together',
    !!c.ui[0].color && !!c.ui[0].border)
  eq('  and reads back as its name',       tintOf(c.ui[0]), 'blue')

  const lbl = faceDecoration(c, 'label', {x: 6, y: 6})
  Patch.apply(c, lbl.patch)
  eq('a label goes on top',                lbl.index, c.ui.length - 1)
  eq('  with text of its own',             c.ui[lbl.index].text, 'Group')

  // The two stores that must NOT pick them up.  Naming a decoration would
  // declare a port for something with no endpoint behind it.
  const ports = {...c.inputs, ...c.outputs, ...c.state}
  const names = Object.keys(ports).length
  normalizeCompound(c)
  eq('normalizeCompound leaves them alone',
    Object.keys({...c.inputs, ...c.outputs, ...c.state}).length, names)
  check('  and adds no name to either',
    !c.ui[0].state && !c.ui[c.ui.length - 1].state)

  // And the worker publishes a face with them on it, unchanged
  const de = await load(c)
  const dc = de.graph.graph.components.wtc
  eq('the hoist still publishes the real elements', pub(dc).wave.data.banks[0].name,
    'PWM')
  eq('  and nothing for the decorations',
    Object.keys(dc.state).length, Object.keys(c.state).length)

  // Reorder, and its inverse, since that is what Back/Front emit
  const n   = c.ui.length
  const mv  = faceReorder(c, [n - 1], 0)
  const was = JSON.parse(JSON.stringify(c.ui))
  Patch.apply(c, mv.patch)
  eq('send to back moves it to index 0',  c.ui[0].ui, 'label')
  eq('  and the panel moved along',       c.ui[1].ui, 'panel')
  eq('  and it says where it landed',     mv.indexes.join(), '0')
  Patch.apply(c, mv.inverse)
  eq('undo puts the order back',
    JSON.stringify(c.ui), JSON.stringify(was))

  const fwd = faceReorder(c, [0], -1)
  Patch.apply(c, fwd.patch)
  eq('bring to front moves it to the end', c.ui[c.ui.length - 1].ui, 'panel')
  eq('  without losing an element',        c.ui.length, n)
  Patch.apply(c, fwd.inverse)
  eq('  and that undoes too', JSON.stringify(c.ui), JSON.stringify(was))

  // A whole selection moves as one, keeping its own order inside the move --
  // which is the thing a per-element del/ins could not do, every index after
  // the first move having shifted under it
  const many = faceReorder(c, [0, 2], -1)
  const top  = [c.ui[0].ui, c.ui[2].ui]
  Patch.apply(c, many.patch)
  eq('a selection goes to the front together',
    [c.ui[n - 2].ui, c.ui[n - 1].ui].join(), top.join())
  eq('  and says where all of it landed', many.indexes.join(),
    [n - 2, n - 1].join())
  Patch.apply(c, many.inverse)
  eq('  and undoes as one', JSON.stringify(c.ui), JSON.stringify(was))

  check('a no-op reorder makes no edit', faceReorder(c, [0], 0) == null)
  check('...as does moving every element there is',
    faceReorder(c, c.ui.map((_, i) => i), -1) == null)
  check('an unknown decoration makes no edit',
    faceDecoration(c, 'nope', {x: 0, y: 0}) == null)
  eq('clearing a tint clears both',
    [tintStyle('').color, tintStyle('').border].join(), ',')
}


// ---- help is inherited, never copied --------------------------------------
//
// A face element must not carry its own copy: a copy freezes, so a typo fixed
// in the source would never reach a face that proxied it.  Three routes in, one
// per kind of element, and all three have to answer.
{
  const at   = configFor('AutoTune')
  const elOf = pick => at.ui.find(e =>
    e.ui == pick || e.state == pick || e.input == pick)

  const c = {
    type: 'compound', name: 'Tuner', width: 4, height: 3,
    inputs: {}, outputs: {}, state: {}, ui: [],
    data: {graph: {components: {at: {type: 'AutoTune', x: 0, y: 0}},
      connections: []}},
  }

  // A port control, a view with a spec of its own, and one whose state entry
  // is empty -- a view of the whole component, which is what the keys are: the
  // degrees they edit are the component's own data, not theirs
  for (const [i, pick] of ['retune', 'trace', 'degrees'].entries()) {
    const src = elOf(pick)
    Patch.apply(c, faceElement(c, {id: 'at', port: elPort(src),
      kind: 'control', ui: src, w: 40, h: 40}, {x: 0, y: i * 50}).patch)
  }

  const [knob, trace, keys] = c.ui
  check('no help is copied onto the face',
    !knob.help && !trace.help && !keys.help)
  eq('a view is named after what it shows', keys.state, 'degrees')

  const fe   = await load(c)
  const face = fe.graph.graph.components.wtc     // what `load` names it
  const leaf = face.data.graph.components.at

  // A CONTROL is a port of its own, mirroring the leaf's travel rather than
  // publishing its object (see portConfig.facePort).  What it must NOT do is
  // carry its own copy of the HELP, which is the point of this block.
  check('a face control mirrors the leaf spec',
    face.inputs.retune !== leaf.inputs.retune &&
    face.inputs.retune.max == leaf.inputs.retune.max)

  // Help is not on the face either: each element asks the leaf's class for it,
  // by the name the leaf knows it by (see test/help.js for the whole of that)
  const ref = el => JSON.stringify(elHelp(face, el))
  eq('  and asks its class for the help',
    ref(knob),  '[{"ref":"AutoTune:input.retune"}]')
  eq('a named view asks under its own name',
    ref(trace), '[{"ref":"AutoTune:state.trace"}]')
  eq('so does one whose entry is empty',
    ref(keys),  '[{"ref":"AutoTune:state.degrees"}]')

  // ...and a face that wants to say something else still can
  Patch.apply(face, [['set', ['ui', 0, 'help'], 'Ours.']])
  eq('an override on the element wins', ref(face.ui[0]), '[{"text":"Ours."}]')

  // ---- the sibling ports a view needs come with it -------------------------
  //
  // A keyboard lights the degrees `scale` and `root` decide, and neither is
  // what it drives.  Without them it fell back to CUSTOM and drew the stored
  // flags -- wrong, and plausible enough to be believed.  Nothing declares
  // them: the element stands for a component, and a component has ports.
  check('the hoist publishes the leaf\'s ports',
    pub(face).degrees.inputs === leaf.inputs)
  check('  so the element resolves to it', elLeaf(face, keys) === pub(face).degrees)
  check('  and a class element to its own component',
    elLeaf(leaf, elOf('notemask')) === leaf)

  leaf.inputs.scale.value = 'Major'
  leaf.inputs.root.value  = 2
  eq('a keyboard on a face sees the scale',
    elLeaf(face, keys).inputs.scale.value, 'Major')
  eq('  and the root',   elLeaf(face, keys).inputs.root.value, 2)
  eq('a named view too', elLeaf(face, trace).inputs.scale.value, 'Major')

  // Set inside the compound with nothing re-published: the face holds the
  // leaf's own map, so there is nothing to go stale
  leaf.inputs.scale.value = 'Blues'
  eq('a value set inside is live on the face',
    elLeaf(face, keys).inputs.scale.value, 'Blues')

  // ---- and a write to one lands on the leaf --------------------------------
  //
  // The UI addresses the compound and the element; `sib` names the port.  A
  // path would be stranded by a face re-pointed or a library restructured --
  // this is re-resolved from the element's ref every time.
  fe.graph.command('set-value',
    {id: 'wtc', port: 'degrees', sib: 'scale', start: 'Blues', end: 'Custom'})

  eq('a sibling write reaches the leaf config', leaf.inputs.scale.value,
    'Custom')
  eq('  and the DSP node',
    fe.graph.components.get('wtc/at').config.inputs.scale.value, 'Custom')
  // Its own key and not `state[element]`, which is the hoist's and is rebuilt
  // from the leaf (see CompoundMap.faceOwn)
  eq('  recorded under the element it went through',
    face.writes.degrees.scale.value, 'Custom')

  // On a class component the same command names no element at all
  fe.graph.command('set-value',
    {id: 'wtc/at', sib: 'root', start: 2, end: 5})
  eq('a class component takes it directly', leaf.inputs.root.value, 5)
  check('  with nothing recorded on it',    !leaf.state?.root)
}


// ---- a sibling write on a LINKED compound survives the project ------------
//
// The leaves are the library's, and the project stores none of them: without
// this the setting is lost on reload, which is the whole reason a write is
// addressed by element and not by path.
{
  libraries.publish('mine', 'Tuned', {
    type: 'compound', name: 'Tuned', width: 4, height: 3,
    inputs: {}, outputs: {}, state: {},
    ui: [{state: 'at', ui: 'notemask', ref: {id: 'at'},
      units: 'px', l: 0, t: 0, w: 180, h: 60}],
    data: {graph: {components: {at: {type: 'AutoTune', x: 0, y: 0}},
      connections: []}},
  })

  const link = (await load(instance({type: 'compound',
    ref: {lib: 'mine', name: 'Tuned'}, x: 1, y: 1}))).graph
  const lc   = link.graph.components.wtc

  link.command('set-value', {id: 'wtc', port: 'at', sib: 'scale',
    start: pub(lc).at.inputs.scale.value, end: 'Blues'})

  eq('a sibling write on a linked face reaches its leaf',
    link.components.get('wtc/at').config.inputs.scale.value, 'Blues')

  const kept = JSON.parse(JSON.stringify(refConfig(lc)))
  eq('the project stores it under the element', kept.writes.at.scale.value,
    'Blues')

  const again = (await load(instance(JSON.parse(JSON.stringify(kept))))).graph
  eq('and a reload puts it back on the leaf',
    again.components.get('wtc/at').config.inputs.scale.value, 'Blues')
  eq('  so the face reads it again',
    pub(again.graph.components.wtc).at.inputs.scale.value, 'Blues')

  // ...and SAVES again.  The push onto the rebuilt leaf is not enough on its
  // own: nothing there records that the value arrived through a face element,
  // so a record the expansion dropped left the second save with nothing to
  // write and the setting came back as the entry's default (Joseph,
  // 2026-09-17).  This is what faceOwn is for.
  const twice = JSON.parse(JSON.stringify(refConfig(again.graph.components.wtc)))
  eq('  and the NEXT save still has it', twice.writes?.at?.scale?.value, 'Blues')

  const third = (await load(instance(twice))).graph
  eq('  so it survives any number of round trips',
    third.components.get('wtc/at').config.inputs.scale.value, 'Blues')
}


// ---- a project written before `writes` had a key of its own ---------------
{
  const {upgradeConfig} = await import(w('engine/upgrade.js'))

  const old = {type: 'compound', ref: {lib: 'mine', name: 'Tuned'},
    state: {at: {writes: {scale: {value: 'Blues'}}}}}

  upgradeConfig(old)
  eq('the record moves off the hoist\'s key', old.writes.at.scale.value, 'Blues')
  check('  and is gone from where it was',    !old.state.at.writes)

  const twice = JSON.parse(JSON.stringify(old))
  upgradeConfig(twice)
  eq('...and a second pass changes nothing',
    JSON.stringify(twice), JSON.stringify(old))
}


// ---- an element narrows its port and never widens it ----------------------
//
// What values a port takes is the component's type definition: the worker
// validates against it and every other view of the same input reads it.  So an
// element that would offer more than the port has is brought back inside --
// which has to hold for a face arriving from a library file or a hand edit and
// not only for one a class declares (see uiElement.elSpec).
{
  const port = {min: 0, max: 10, step: 1, default: 5, choices: ['a', 'b', 'c']}
  const el   = ui => elSpec(port, ui)

  check('an element that overrides nothing gets the port itself',
    elSpec(port, {}) === port)

  eq('a raised min narrows',       el({min: 3}).min,  3)
  eq('a lowered one cannot widen', el({min: -5}).min, 0)
  eq('a lowered max narrows',      el({max: 7}).max,  7)
  eq('a raised one cannot widen',  el({max: 99}).max, 10)

  // Coarser is FEWER values, so that is the direction a step may go
  eq('a coarser step narrows',     el({step: 2}).step,   2)
  eq('a finer one cannot widen',   el({step: 0.1}).step, 1)

  const some = el({choices: ['c', 'a', 'z']}).choices
  eq('choices intersect, in the element`s order', some.join(), 'c,a')
  eq('and a choice the port lacks is dropped',
    el({choices: ['z']}).choices.length, 0)

  // Whoever set it, the default has to be one of the values on offer
  eq('a narrowed range takes the default with it', el({max: 2}).default, 2)
  eq('and an out of range default is clamped', el({default: 99}).default, 10)

  // How a value READS reaches nothing outside the element
  eq('scale is a plain override', el({scale: 'log'}).scale, 'log')

  check('the port itself is untouched',
    port.min == 0 && port.max == 10 && port.choices.length == 3)

  // Nothing to narrow against: a port that declares no contract for a key
  eq('an element decides what the port does not say',
    elSpec({}, {min: 2}).min, 2)

  // A stepped range IS a choice list written the long way, which is what a root
  // note picker is: the element supplies the labels and no values at all
  const roots = specChoices({type: 'scalar', min: 0, max: 11, step: 1})
  eq('a stepped range enumerates its own choices', roots.length, 12)
  eq('  from its min',                             roots[0],     0)
  eq('  to its max',                               roots[11],    11)
  eq('choices win over a range', specChoices(port).join(), 'a,b,c')
  eq('and a range with no step enumerates nothing',
    specChoices({min: 0, max: 1}).length, 0)
}


// ---- the published bag is where an element's DOCUMENT lives ---------------
// Which is what lets a class's PANEL open on a compound that wraps it: the
// panel is chosen by the type published under the element (see
// ui/panels/index.panelFor) and then reads and writes that element's bag
// through its port, exactly as the face's own views do (see ui/panelHost.js and
// ui/FrameEditor.vue).
//
// So the two halves of that are checked here: the bag a class component
// publishes is NOT a data bag -- a class keeps one, in `config.data`, and what
// it publishes under a state name is a signal payload -- while a compound's IS,
// and elData tells them apart with no case of its own.
{
  const doc = {frames: [{kind: 'equation', src: 'tanh(3*x)'}], frame: 0}
  const wtc = (await load(buildFace(newCompound(doc)))).graph
    .graph.components.wtc

  check('a compound publishes the leaf data as a BAG',
    !!pub(wtc).wave.data && elData(wtc, WT_EL) === pub(wtc).wave.data)
  eq('...which is where the document is',
    elData(wtc, WT_EL).frames[0].src, 'tanh(3*x)')
  eq('...and the port that addresses it is the element name',
    elPort(WT_EL), 'wave')

  // A CLASS component declares state entries too -- a Distortion has `curve`
  // and `harm` -- and publishes a message index under them, never a bag.  So a
  // panel over one falls through to the component's own data, which is why the
  // same panel code serves both with no case of its own.
  const cls = (await load({type: 'Distortion', x: 0, y: 0}))
    .graph.graph.components.wtc

  check('a class publishes no bag under its own state names',
    cls.state.curve.data === undefined &&
    elData(cls, {state: 'curve'}) === cls.data)

  // ...nor a TYPE, which is the other half of the same asymmetry: the panel a
  // click opens is looked up by the type published under the element, so a
  // class naming one there would send its own elements to another class's
  // panel (see ui/panels/index.panelFor)
  check('...nor a type', cls.state.curve.type === undefined &&
    cls.state.harm.type === undefined)
  check('...so its documents are its own data',
    Array.isArray(elData(cls, {state: 'curve'}).banks[0].frames))

  // ...and the frame index travels as a NUMBER, not the '@frame' token, so a
  // stored index past the end cannot make a view read off the document
  const at = {state: 'wave', data: ['frames', 0]}
  eq('a numeric frame path resolves', elValue(wtc, at).src, 'tanh(3*x)')
  eq('...and its write path names the same entry',
    elDataPath(wtc, at).join('.'), 'data.frames.0')
}


// ---- cleared and laid out again -------------------------------------------
// Removing an element takes the external name it declared with it, so the same
// elements dragged back on are called what they were called.  They came back
// as `<name>2` while a control's declaration stayed behind holding the name.
{
  const c     = buildFace(newCompound(PWM))
  const names = () => c.ui.map(u => u.state ?? u.input ?? u.output).join()
  const was   = names()

  eq('a face names its elements after the ports', was, 'wave,index')

  const gone = faceRemove(c, c.ui.keys())
  Patch.apply(c, gone.patch)

  check('removing them empties the face', !c.ui.length)
  check('  and frees every name they held',
    !Object.keys(c.inputs).length && !Object.keys(c.state).length)

  Patch.apply(c, gone.inverse)
  eq('undo puts them back, names and all', names(), was)
  eq('  with the input still declared',    c.inputs.index.type, 'signal')

  Patch.apply(c, faceRemove(c, c.ui.keys()).patch)
  buildFace(c)
  eq('re-added, they take their names again', names(), was)

  // A class element binds a port the class already has, so removing it must
  // not take the class's own declaration with it (see faceClassElement)
  const cls = {type: 'Wavetable', inputs: {index: {type: 'signal'}}, state: {},
    ui: [{input: 'index', ui: 'knob'}]}
  Patch.apply(cls, faceRemove(cls, [0], true).patch)
  check('a class face keeps what the class declares',
    !cls.ui.length && !!cls.inputs.index)
}


// ---- one inner endpoint, shown twice --------------------------------------
// A face may show the same endpoint as often as it likes: a knob and a readout
// of one port, two views of one table.  Each element gets an external name of
// its own, and both names hoist the SAME leaf spec -- so they read and write
// one value with nothing to keep them in step, which is why nothing refuses it
// (see FaceEditor.selTargets).
{
  const c  = newCompound(PWM)
  const el = {id: 'wt', port: 'index', kind: 'control', type: 'signal',
    ui: {input: 'index', ui: 'knob'}, w: 40, h: 40}

  Patch.apply(c, faceElement(c, el, {x: 0,  y: 0}).patch)
  Patch.apply(c, faceElement(c, el, {x: 60, y: 0}).patch)

  eq('a second element on one endpoint is named apart',
    c.ui.map(u => u.input).join(), 'index,index2')
  eq('  and both point at the same inner port',
    c.ui.map(u => refKey(u.ref)).join(), 'wt.index,wt.index')

  const twice = await load(c)
  const face  = twice.graph.graph.components.wtc
  const inner = face.data.graph.components.wt

  // Two CONTROLS over one leaf port are two ports of their own, each with its
  // own position -- and each written onto that leaf, so the last one written is
  // what the leaf hears.  They were one port when a face element was another
  // name for the leaf's (see AudioGraph._seedFace).
  check('  each is a port of its own',
    face.inputs.index !== inner.inputs.index &&
    face.inputs.index2 !== inner.inputs.index &&
    face.inputs.index !== face.inputs.index2)

  twice.graph.command('set-value',
    {id: 'wtc', port: 'index2', key: 'value', end: 0.25})
  eq('  and holds what was set on it',    face.inputs.index2.value, 0.25)
  eq('  which is what the leaf hears',    inner.inputs.index.value, 0.25)
  check('  the other keeping its own',    face.inputs.index.value != 0.25)
}


// ---- a second view added from the toolbar ---------------------------------
// The [+] on a compound offers the face's OWN names, and the element it makes
// takes the inner endpoint from whatever already answers to that name.  Without
// that ref the hoist publishes nothing under it and it draws as an empty box --
// which is the whole of why the button used to be a class's alone.
{
  const c  = newCompound(PWM)
  const el = {id: 'wt', port: 'wave', kind: 'view', type: 'signal',
    ui: {state: 'wave', ui: 'sigplot'}, w: 60, h: 40}

  Patch.apply(c, faceElement(c, el, {x: 0, y: 0}).patch)
  const name = c.ui[c.ui.length - 1].state

  // The same name, drawn another way -- a grain as a plot and as an XY pad
  Patch.apply(c, faceClassElement(c,
    {dir: 'state', name, ui: 'xypad', w: 60, h: 60}, {x: 0, y: 50}).patch)

  const made = c.ui[c.ui.length - 1]
  eq('an added view takes the inner endpoint of its twin',
    refKey(made.ref), 'wt.wave')
  eq('  and its name, so the two are views of one thing', made.state, name)
  eq('  drawn the way it was asked for', made.ui, 'xypad')

  const two = await load(c)
  check('  and the hoist publishes for it',
    !!pub(two.graph.graph.components.wtc)[name]?.inputs)

  // A name nothing on the face answers to has no ref to copy, so there is
  // nothing to take -- the element would be dead, and this says so rather than
  // making one that draws as a hole
  const bare = faceClassElement(c,
    {dir: 'state', name: 'nowhere', ui: 'sigplot', w: 10, h: 10}, {x: 0, y: 0})
  check('a name with nothing behind it gets no ref',
    !bare.patch[0][2].ref)
}


// ---- an element that binds more than one port -----------------------------
// An XY pad drives one port per axis.  Each is a port of the face like any
// other -- named, declared, wireable -- and the pad owns both, which is what
// `more` says (see elBinds).  Before this the second axis was named but never
// declared, so nothing could be wired to it and deleting an unrelated element
// orphaned it.
{
  const c  = newCompound(PWM)
  const el = {id: 'wt', port: 'index', kind: 'control', type: 'signal',
    ui: {input: 'index', ui: 'knob'}, w: 40, h: 40}

  Patch.apply(c, faceElement(c, el, {x: 0, y: 0}).patch)
  const at = c.ui.length - 1
  Patch.apply(c, [['set', ['ui', at, 'ui'], 'xypad']])

  // The Y axis, pointed at another inner port
  Patch.apply(c, faceBind(c, at, 0,
    {id: 'wt', port: 'unison'}, 'scalar').patch)

  const pad = c.ui[at]
  eq('an extra binding is named after the endpoint',
    pad.more?.[0]?.input, 'unison')
  eq('  and points at it', refKey(pad.more[0].ref), 'wt.unison')
  check('  and is DECLARED, which is what makes it wireable',
    !!c.inputs.unison)
  eq('the element binds both, primary first',
    elBinds(pad).map(b => b.name).join(), 'index,unison')

  // Re-pointed: the name it gives up goes with it rather than being left as a
  // port nothing on the face can reach
  const move = faceBind(c, at, 0, {id: 'wt', port: 'detune'}, 'scalar')
  const was  = JSON.parse(JSON.stringify(c))
  Patch.apply(c, move.patch)
  eq('re-pointing renames it after the new endpoint',
    c.ui[at].more[0].input, 'detune')
  check('  and takes the old declaration with it',
    !c.inputs.unison && !!c.inputs.detune)
  Patch.apply(c, move.inverse)
  eq('  and undoes whole', JSON.stringify(c), JSON.stringify(was))

  // Removing the element takes BOTH declarations, not just its primary
  const gone = {...c, ui: [...c.ui]}
  Patch.apply(gone, faceRemove(gone, [at]).patch)
  check('removing it takes every port it declared',
    !gone.inputs.index && !gone.inputs.unison)

  // The worker publishes one config per binding, so both are on the face
  const two = await load(c)
  const fc  = two.graph.graph.components.wtc
  check('the hoist publishes both bindings',
    !!fc.inputs.index && !!fc.inputs.unison)

  // ...and ROUTES both.  Publishing is what the UI reads; this is what a wire
  // follows, and mapping only the primary is why modulating a Y axis did
  // nothing at all -- the port existed, took a connection, and resolved to no
  // leaf (see CompoundMap.portMap).
  // Each routes straight to its leaf, wired or not: a wire onto a face knob is
  // a LAYER on that leaf's own port and never a node in between, so there is
  // one answer to what the port names (see CompoundMap.leafRefs)
  const map = two.graph.compounds.get('wtc').portMap
  eq('and routes the primary binding',
    JSON.stringify(map.in.index), '[{"id":"wt","port":"index"}]')

  two.graph.command('add-comp', {id: 'lfo', config:
    {type: 'XYPad', x: 0, y: 6, inputs: {x: {value: 1}}}})
  two.graph.command('add-con',
    {srcID: 'lfo', srcPort: 'x', dstID: 'wtc', dstPort: 'index'})

  eq('  and a wire onto it names the same leaf',
    JSON.stringify(map.in.index), '[{"id":"wt","port":"index"}]')
  check('  layering the face`s knob over it',
    two.graph.components.get('wtc/wt').layered('index',
      two.graph.graph.components.wtc.inputs.index))
  eq('...and the extra one just the same',
    JSON.stringify(map.in.unison), '[{"id":"wt","port":"unison"}]')

  // Which is what a connection into either of them resolves through
  const leafOf = port =>
    two.graph.compounds.resolveInputs('wtc', port).map(refKey).join()

  eq('a wire into the primary reaches that port',
    leafOf('index'), 'wtc/wt.index')
  eq('...and the extra one, with nothing wired, reaches its leaf',
    leafOf('unison'), 'wtc/wt.unison')

  // A class face binds by name alone -- there is no inner endpoint
  const cls = {type: 'compound', inputs: {a: {}, b: {}}, outputs: {}, state: {},
    ui: [{ui: 'xypad', input: 'a'}]}
  Patch.apply(cls, faceBindName(cls, 0, 0, 'b').patch)
  eq('a class face binds an axis by name', cls.ui[0].more[0].input, 'b')
  check('  and declares nothing new', Object.keys(cls.inputs).join() == 'a,b')
}


// ---- ...and one that ARRIVES binding more than one ------------------------
// The XY Pad component's own element binds its Y axis by NAME, because a class
// element has no inner endpoint to point at.  So dragging it onto a compound
// has to re-point EVERY binding and declare every one, not just the primary:
// carried across as it stood, the pad named an axis the face never declared,
// and the hoist threw on a binding with no ref.
{
  const pad = configFor('XYPad')
  const src = pad.ui.find(u => u.ui == 'xypad')

  eq('the class element binds its axes and press by name alone',
    JSON.stringify(src.more), '[{"input":"y"},{"input":"gate"}]')

  // A compound with a `gate` input of its OWN, which is the collision that made
  // this a live bug: the pad carried the NAME `gate`, resolved it against
  // whatever face it landed on, and on an instrument that is the note gate --
  // so pressing the pad played a note (see ui/XYPad.vue).
  const c = {type: 'compound', name: 'XY', width: 4, height: 3,
    inputs: {gate: {type: 'signal'}}, outputs: {}, state: {}, ui: [],
    data: {graph: {components: {xy: {...pad, x: 0, y: 0}}, connections: []}}}

  const drag = faceElement(c, {id: 'xy', port: 'x', kind: 'control',
    type: 'scalar', types: {x: 'scalar', y: 'scalar', gate: 'scalar'},
    ui: src, w: 120, h: 120}, {x: 0, y: 0})

  const before = JSON.stringify(c)
  Patch.apply(c, drag.patch)

  eq('the drag re-points every binding',
    elBinds(c.ui[0]).map(b => refKey(b.ref ?? {})).join(), 'xy.x,xy.y,xy.gate')
  eq('  and declares every one',      Object.keys(c.inputs).join(),
    'gate,x,y,gate2')
  eq('  as the port it really is',    c.inputs.y?.type, 'scalar')

  // The press is a BINDING, so it is deduped away from the face's own `gate`
  // and points at the pad's port -- it can no longer name one it was never
  // pointed at
  eq('the press takes a name of its own',
    elBinds(c.ui[0])[2]?.name, 'gate2')
  eq('  pointed at the pad, not the face gate',
    refKey(elBinds(c.ui[0])[2].ref), 'xy.gate')

  // ...and no key holding a port NAME travels at all.  `bipolar` is gone from
  // the class face outright, so this is an OLD one carrying it: the key must
  // not reach a face where that name means something else, or nothing.
  const stale = faceElement(c, {id: 'xy', port: 'x', kind: 'control',
    type: 'scalar', ui: {...src, bipolar: 'bipolar'}, w: 120, h: 120},
  {x: 0, y: 0})

  // The element the patch would insert, which is the `ins` op's payload
  const [, , entry] = stale.patch.find(([op]) => op == 'ins')

  check('a stale port name is left behind', entry.bipolar == undefined)
  check('  and so is the old gate name',  c.ui[0].gate == undefined)

  const both = (await load(c)).graph.graph.components.wtc
  check('the hoist publishes both axes', !!both.inputs.x && !!both.inputs.y)
  eq('  the extra one from its leaf',    both.inputs.y?.min, -1)

  // Undo takes both declarations with it, or the face keeps a port nothing on
  // it can reach -- the same rule faceRemove follows
  const undone = JSON.parse(JSON.stringify(c))   // deep: it deletes from both
  Patch.apply(undone, drag.inverse)
  eq('undo puts the face back exactly', JSON.stringify(undone), before)

  // The guard behind all of it: an unbound binding publishes nothing rather
  // than throwing on the audio thread (see CompoundMap.hoistFace)
  const bare = JSON.parse(JSON.stringify(c))
  delete bare.ui[0].more[0].ref

  let threw = null
  try {hoistConfig(bare)} catch (e) {threw = e}
  check('an unbound binding does not throw', !threw, threw?.message ?? '')
  // Its declaration stands -- nothing here removes one -- but the leaf's spec
  // is not published over it, which is the whole of what "unbound" means
  check('  and publishes nothing under its name',
    bare.inputs.y?.min == undefined && bare.inputs.x?.min == -1)
}


// ---- a whole selection dragged onto a face at once ------------------------
// Every element is placed against the ones added before it: mapping over the
// untouched compound gave them all the same `ui` index and let two of them
// take the same name (see faceElements).
{
  const c = {type: 'compound', name: 'Two', width: 4, height: 3,
    inputs: {}, outputs: {}, state: {}, ui: [],
    data: {graph: {components: {
      a: {type: 'Gain', x: 0, y: 0}, b: {type: 'Gain', x: 1, y: 0},
    }, connections: []}}}

  // The same port name on two different components, which is the case that
  // collided -- plus a port element, which declares an external input too
  const els = [
    {id: 'a', port: 'gain', kind: 'control', type: 'signal',
      ui: {input: 'gain', ui: 'knob'}, w: 40, h: 40, pos: {x: 0, y: 0}},
    {id: 'b', port: 'gain', kind: 'control', type: 'signal',
      ui: {input: 'gain', ui: 'knob'}, w: 40, h: 40, pos: {x: 50, y: 0}},
    {id: 'b', port: 'audio', kind: 'port', out: false, type: 'audio',
      ui: {input: 'audio', ui: 'port'}, w: 8, h: 8, pos: {x: 0, y: 60}},
  ]

  const edit = faceElements(c, els)
  Patch.apply(c, edit.patch)

  eq('a selection lands as one edit',    c.ui.length, 3)
  eq('  each keeps its own position',    c.ui.map(u => u.l).join(), '0,50,0')
  eq('  and its own inner endpoint',
    c.ui.map(u => `${u.ref.id}.${u.ref.port}`).join(), 'a.gain,b.gain,b.audio')
  eq('  a clashing name is deduped',
    c.ui.map(u => u.input).join(), 'gain,gain2,audio')
  eq('  and both are declared',          Object.keys(c.inputs).join(),
    'gain,gain2,audio')

  // The inverse runs in one go, so it undoes them from the last index down --
  // deleting the first one first would shift the rest out from under it
  Patch.apply(c, edit.inverse)
  check('one undo takes the lot back',
    !c.ui.length && !Object.keys(c.inputs).length)

  // One element still reads as the single add it is
  eq('a single drop is unchanged',
    faceElements(c, [els[0]]).desc, faceElement(c, els[0], els[0].pos).desc)
}


done('face')
