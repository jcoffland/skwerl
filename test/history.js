// One undo history per document, fed by the graph mirror (see
// engine/History.js, engine/CompGraphHistory.js, docs/Undo_and_Versions.md
// Part 3).
//
// An entry is one gesture, tagged with what it touched; a SCOPE is where Ctrl-Z
// was pressed.  Undo from a scope takes the latest entry touching it, an editor
// visit lying strictly inside it as one step, and drags along a later change to
// the same thing after asking.  What has to hold is that every one of those
// steps puts the graph back EXACTLY -- nested compound internals included,
// which the root mirror now applies itself by path.
//
// An edit carries its patch and the caller's inverse, from where its gesture
// started, and the mirror records the two lean: where the inverse sets a whole
// list or bag back, only what differs is kept (see engine/Patch.js).  So
// Patch's lean and diff are checked here too, against random edits, as are the
// provisional groups a gesture is held in and what a delete stores.
//
// Standing alone the mirror's history replays into the mirror synchronously,
// so a step has landed by the time its promise resolves.
//
//   node test/history.js      (regenerate test/.work first: test/build.sh)
import {join} from 'path'
import {installGlobals, WORK} from './lib/harness.js'
import {check, same, done} from './lib/check.js'

await installGlobals()

const w = p => join(WORK, p)
const {within, inScope, overlaps, dataTag} =
  await import(w('engine/History.js'))
const {default: CompGraphHistory} =
  await import(w('engine/CompGraphHistory.js'))
const {configFor} = await import(w('engine/faces.js'))
const {hoistConfig} = await import(w('engine/CompoundMap.js'))
const {OWNED}       = await import(w('engine/portConfig.js'))
const {default: Patch} = await import(w('engine/Patch.js'))
const {refConfig}      = await import(w('engine/Libraries.js'))
const {default: editHost} = await import(w('ui/editHost.js'))

const json = v => JSON.stringify(v)
const snap = g => json(g.graph)

// ...with its keys sorted: a component deleted and put back is the last key of
// its graph, which is not a difference in the graph
const sorted = v => Array.isArray(v) ? v.map(sorted) : v && typeof v == 'object'
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sorted(v[k])])) : v
const canon  = g => json(sorted(g.graph))

// A component with a document of its own, the shape a Lanes' is
const leaf = (type, data) => ({...configFor(type), data})

// A deleted component is stored slim, and the WORKER puts back the rest: a
// class component from its type, its data and what each input owns, a compound
// by hoisting its face from its leaves (see CompGraphHistory `kept`,
// AudioComponent).  Standing alone there is no worker, so this is it.
function rebuilt(id, c) {
  if (c.type == 'compound') {
    const graph = c.data?.graph
    if (!graph) return c
    const components = Object.fromEntries(Object.entries(graph.components ?? {})
      .map(([k, inner]) => [k, rebuilt(`${id}/${k}`, inner)]))
    return hoistConfig({...c, data: {...c.data, graph: {...graph, components}}},
      id)
  }

  const out = configFor(c.type, c.data)
  for (const [port, cfg] of Object.entries(out.inputs))
    for (const k of OWNED) if (k in (c.inputs?.[port] ?? {}))
      cfg[k] = c.inputs[port][k]
  for (const k of ['layout', 'disabled', 'shared']) if (k in c) out[k] = c[k]

  return out
}


const worker = g => {
  const send = g.sink.send
  g.sink.send = (cmd, data) => send(cmd, cmd != 'add-comp' ? data
    : {...data, config: rebuilt(data.id, data.config)})
  return g
}


// A graph with `ids` in it, and nothing on its history
const graph = (...ids) => {
  const g = worker(new CompGraphHistory())
  for (const id of ids)
    g.command('add-comp', {id, config: leaf('FilterSVF', {x: 0})})
  g.sink.clear()

  return g
}

const copy    = v => v === undefined ? v : JSON.parse(JSON.stringify(v))
const valueAt = (root, path) => path.reduce((o, k) => o?.[k], root)

// One edit, as a panel commits it: the value at `path` in the config, and what
// it was, as a knob remembers its value on the first move
const edit = (g, id, path, value, desc = `edit ${id}`) => {
  const was = valueAt(g._resolveComp(id), path)
  g.command('edit', {id, patch: [['set', path, value]],
    inverse: [was === undefined ? ['del', path] : ['set', path, copy(was)]],
    desc})
}

const xOf  = (g, id) => g._resolveComp(id).data.x
const ns   = h => h.entries.map(e => e.n)
const live = h => h.entries.filter(e => e.done).length


// ---- where a tag ends ----------------------------------------------------
console.log('where a tag ends')
{
  check('a tag is within itself', within('c5', 'c5'))
  check('...and everything is within the empty prefix', within('c5#', ''))
  check('c50 is not under c5', !within('c50', 'c5'))
  check('...nor c50: under c5:', !within('c50:data', 'c5:'))
  check('c5:data is under c5', within('c5:data', 'c5'))
  check('...and c5# is under c5', within('c5#', 'c5'))
  check('c5# is not under c5:', !within('c5#', 'c5:'))
  check('...nor c5: under c5#', !within('c5:data', 'c5#'))
  check('lanes/30 is not under lanes/3',
    !within('c5:data/lanes/30', 'c5:data/lanes/3'))
  check('...and lanes/3/clips is',
    within('c5:data/lanes/3/clips', 'c5:data/lanes/3'))
  check('a compound\'s inside is under its prefix', within('c3/x@', 'c3/'))
  check('...and c30/x is not', !within('c30/x', 'c3/'))

  check('inScope takes any tag in any prefix',
    inScope(['c9#', 'c5:data/lanes/3'], ['c1:', 'c5:']))
  check('...and nothing out of it', !inScope(['c50:data'], ['c5:', 'c5#']))
  check('a clip overlaps the lane list it is in',
    overlaps(['c5:data/lanes/3'], ['c5:data/lanes']))
  check('...either way round',
    overlaps(['c5:data/lanes'], ['c5:data/lanes/3']))
  check('...and not the next lane but twenty-seven',
    !overlaps(['c5:data/lanes/30'], ['c5:data/lanes/3']))
  check('a document does not overlap where the box sits',
    !overlaps(['c5:data'], ['c5#']))
}


// ---- only what differs ------------------------------------------------------
// A view remembers the whole of what it touched as the start of its gesture --
// a lane list, to move one point -- and the history keeps only what differs
// between that start and where the patch ends (see Patch.lean)
console.log('\nonly what differs')
{
  const lanes = [0, 1, 2].map(n => ({name: 'L' + n,
    points: [{t: 0, v: n}, {t: 0.5, v: n}, {t: 1, v: n}]}))
  const moved = copy(lanes)
  moved[1].points[2].v = 9
  const at = ['data', 'lanes']

  same('a whole list set, one point changed, is that point both ways',
    Patch.lean([['set', at, moved]], [['set', at, lanes]]),
    {patch: [['set', [...at, 1, 'points', 2, 'v'], 9]],
      inverse: [['set', [...at, 1, 'points', 2, 'v'], 1]]})

  same('...as are minimal ops under a whole-snapshot inverse',
    Patch.lean([['set', [...at, 1, 'points', 2], {t: 1, v: 9}]],
      [['set', at, lanes]]),
    {patch: [['set', [...at, 1, 'points', 2, 'v'], 9]],
      inverse: [['set', [...at, 1, 'points', 2, 'v'], 1]]})

  same('...and an ins under one is an ins, undone by a del',
    Patch.lean([['ins', [...at, 1], {name: 'new'}]], [['set', at, lanes]]),
    {patch: [['ins', [...at, 1], {name: 'new'}]],
      inverse: [['del', [...at, 1]]]})

  same('nothing changed under it is nothing at all',
    Patch.lean([['set', at, copy(lanes)]], [['set', at, lanes]]),
    {patch: [], inverse: []})

  // Two starts remembered, and an op under neither: each place said once, in
  // the patch's own order, and the op the caller undid itself left as it was
  const data = {x: 1, pts: [1, 2, 3], bag: {a: 1, b: 2}}
  const two  = Patch.lean(
    [['set', ['data', 'pts'], [1, 5, 3]], ['set', ['name'], 'B'],
      ['set', ['data', 'bag', 'b'], 7]],
    [['set', ['data', 'pts'], data.pts], ['set', ['name'], 'A'],
      ['set', ['data', 'bag'], data.bag]])
  same('several whole starts each become what differs',
    two.patch, [['set', ['data', 'pts', 1], 5], ['set', ['name'], 'B'],
      ['set', ['data', 'bag', 'b'], 7]])
  same('...and the op outside them passes through, both ways',
    two.inverse, [['set', ['data', 'pts', 1], 2], ['set', ['name'], 'A'],
      ['set', ['data', 'bag', 'b'], 2]])

  same('a forward op no inverse covers passes through untouched',
    Patch.lean([['set', ['data', 'x'], 2], ['set', ['data', 'pts', 0], 9]],
      [['set', ['data', 'pts'], data.pts]]),
    {patch: [['set', ['data', 'x'], 2], ['set', ['data', 'pts', 0], 9]],
      inverse: [['set', ['data', 'pts', 0], 1]]})

  same('primitives are left alone, however long',
    Patch.lean([['set', ['data', 'blob'], 'y'.repeat(50)]],
      [['set', ['data', 'blob'], 'x'.repeat(50)]]),
    {patch: [['set', ['data', 'blob'], 'y'.repeat(50)]],
      inverse: [['set', ['data', 'blob'], 'x'.repeat(50)]]})
  same('...as are a del and an ins, and a key that was not there',
    Patch.lean([['ins', ['l', 0], 5], ['set', ['o', 'n'], {a: 1}]],
      [['del', ['l', 0]], ['del', ['o', 'n']]]),
    {patch: [['ins', ['l', 0], 5], ['set', ['o', 'n'], {a: 1}]],
      inverse: [['del', ['l', 0]], ['del', ['o', 'n']]]})

  // A value set and then edited inside, under one start: working out the end
  // must not do that to the caller's own objects, which the mirror applies
  // next -- and which may be the start itself (see FrameEditor.setDoc)
  const was   = {pts: [1, 2]}
  const patch = [['set', ['data'], {pts: [1, 3]}],
    ['ins', ['data', 'pts', 0], 0]]
  Patch.lean(patch, [['set', ['data'], was]])
  same('...and what it is handed is not changed', [patch, was],
    [[['set', ['data'], {pts: [1, 3]}], ['ins', ['data', 'pts', 0], 0]],
      {pts: [1, 2]}])
}


// Random documents and random edits: the start and the end set whole, and
// minimal ops under a whole start, each leaned and applied both ways.  The
// document has to land and come back exactly, whatever the edits were -- but
// for the order of its keys, since a key deleted and put back is the last of
// its bag
const eqv = (a, b) => json(sorted(a)) == json(sorted(b))
const rng = (seed => () => {
  seed = seed + 0x6d2b79f5 | 0
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed)
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
  return ((t ^ t >>> 14) >>> 0) / 4294967296
})(20260924)

const pick   = list => list[Math.floor(rng() * list.length)]
const bagOf  = v => v != null && typeof v == 'object'
const value  = (depth = 0) => {
  const r = rng()
  if (2 < depth || r < 0.4) return pick([0, 1, 'a', true, null, 2.5])
  if (r < 0.7) return Array.from({length: Math.floor(rng() * 4)},
    () => value(depth + 1))
  return Object.fromEntries(Array.from({length: Math.floor(rng() * 4)},
    (_, i) => ['k' + Math.floor(rng() * 6) + i, value(depth + 1)]))
}

// A path to somewhere in `root`, and a valid op there
const randomOp = root => {
  const path = []
  let at = root
  while (rng() < 0.6) {
    const keys = Object.keys(at).filter(k => bagOf(at[k]))
    if (!keys.length) break
    const k = pick(keys)
    path.push(Array.isArray(at) ? +k : k)
    at = at[k]
  }

  const keys = Object.keys(at)
  if (Array.isArray(at)) {
    const r = rng()
    if (r < 0.3 && keys.length) return ['del', [...path, +pick(keys)]]
    if (r < 0.6) return ['ins', [...path, Math.floor(rng() * (at.length + 1))],
      value()]
    return ['set', [...path, Math.floor(rng() * (at.length + 1))], value()]
  }
  if (rng() < 0.3 && keys.length) return ['del', [...path, pick(keys)]]
  return ['set', [...path, rng() < 0.5 && keys.length ? pick(keys) :
    'n' + Math.floor(rng() * 8)], value()]
}

// A random document, and random ops that edit it
const randomEdit = () => {
  const was = {d: value(), l: [value(), value()], o: {x: value()}}
  const now = copy(was)
  const ops = []

  for (let n = 1 + Math.floor(rng() * 5); n; n--) {
    const op = randomOp(now)
    Patch.apply(now, copy([op]))
    ops.push(op)
  }

  return {was, now, ops}
}

{
  let bad = 0, ops = 0, first = ''

  for (let i = 0; i < 2000; i++) {
    const edit = randomEdit()
    const {was, now} = edit
    ops += edit.ops.length

    const whole = rng() < 0.5
    const patch = whole ? [['set', ['doc'], now]]
      : edit.ops.map(([t, p, v]) => [t, ['doc', ...p], v])
    const lean  = copy(Patch.lean(copy(patch), [['set', ['doc'], copy(was)]]))

    const root = {doc: copy(was)}
    Patch.apply(root, lean.patch)
    const went = eqv(root.doc, now)
    Patch.apply(root, lean.inverse)

    if ((!went || !eqv(root.doc, was)) && !bad++)
      first = json({was, patch, lean})
  }

  check(`2000 random edits, ${ops} ops, leaned, land and undo exactly`, !bad,
    bad ? `${bad} bad, first ${first}` : '')
}


// ---- the fewest ops ---------------------------------------------------------
// What a view with the whole of what it edited writes: what changed, not the
// list it is in -- or the value whole, where that is smaller
console.log('\nthe fewest ops')
{
  const pts = Array.from({length: 200}, (_, i) => ({t: i / 199, v: i % 7}))
  const moved = pts.map((p, i) => i == 120 ? {...p, v: 0.5} : p)
  const at    = ['data', 'points']
  const ops   = Patch.diff(at, pts, moved)

  same('one point of 200 moved is one set', ops,
    [['set', [...at, 120, 'v'], 0.5]])

  same('a point added is one ins', Patch.diff(at, pts,
    [...pts.slice(0, 50), {t: 0.25, v: 9}, ...pts.slice(50)]),
  [['ins', [...at, 50], {t: 0.25, v: 9}]])
  same('...and one taken out one del', Patch.diff(at, pts,
    pts.filter((_, i) => i != 77)), [['del', [...at, 77]]])
  same('nothing changed is no op', Patch.diff(at, pts, JSON.parse(json(pts))),
    [])

  const was = {a: 1, b: 2, c: 3, d: 4}
  const now = {a: 5, b: 6, c: 7, d: 8}
  same('everything changed is the value whole, being smaller',
    Patch.diff(['data', 'clip'], was, now), [['set', ['data', 'clip'], now]])
  same('a value that was not there is set',
    Patch.diff(['data', 'x'], undefined, 1), [['set', ['data', 'x'], 1]])
  same('...and one that goes is deleted',
    Patch.diff(['data', 'x'], 1, undefined), [['del', ['data', 'x']]])

  // A clip list, which is where the history used to take every lane twice: a
  // clip trimmed, one cut from the middle, one pasted in
  const clips = Array.from({length: 50}, (_, i) =>
    ({at: i * 2, len: 1, bars: 1, points: [{t: 0, v: 0}, {t: 1, v: i / 50}]}))
  const trim = clips.map((c, i) => i == 30 ? {...c, len: 0.5} : c)
  same('a clip trimmed is its new length',
    Patch.diff(['lanes', 0, 'clips'], clips, trim),
    [['set', ['lanes', 0, 'clips', 30, 'len'], 0.5]])
  const cut = clips.filter((_, i) => i != 10)
  check('a clip cut is one del', json(Patch.diff(['c'], clips, cut)) ==
    json([['del', ['c', 10]]]))

  // ...and the round trip, over random documents
  let bad = 0, sets = 0
  for (let i = 0; i < 1000; i++) {
    const was = {d: value(), l: [value(), value(), value()]}
    const now = JSON.parse(json(was))
    for (let n = 1 + Math.floor(rng() * 4); n; n--)
      Patch.apply(now, JSON.parse(json([randomOp(now)])))

    const root = {doc: JSON.parse(json(was))}
    const ops  = Patch.diff(['doc'], was, now)
    Patch.apply(root, JSON.parse(json(ops)))
    if (!eqv(root.doc, now)) bad++
    Patch.apply(root, JSON.parse(json(Patch.diff(['doc'], now, was))))
    if (!eqv(root.doc, was)) bad++
    if (ops.length == 1 && json(ops[0][1]) == '["doc"]') sets++
  }

  check('a diff of 1000 random edits lands, and undoes', !bad,
    `${bad} bad, ${sets} taken whole`)
}


// ---- one gesture, one entry ----------------------------------------------
console.log('\none gesture, one entry')
{
  const g = graph('a', 'b')
  const h = g.sink

  edit(g, 'a', ['data', 'x'], 1)
  check('an edit is one entry', h.entries.length == 1)
  same('...tagged by the path it wrote', h.entries[0].tags, ['a:data/x'])
  same('...and called what it did', h.entries[0].desc, 'edit a')

  g.command('begin-block', 'both')
  edit(g, 'a', ['data', 'x'], 2)
  edit(g, 'b', ['data', 'x'], 2)
  check('a block is open until it ends', h.entries.length == 1)
  g.command('end-block')

  check('...and then it is one entry', h.entries.length == 2)
  same('...named for the block', h.entries[1].desc, 'both')
  same('...with everything it touched', h.entries[1].tags,
    ['a:data/x', 'b:data/x'])

  g.command('begin-block', 'outer')
  edit(g, 'a', ['data', 'x'], 3)
  g.command('begin-block', 'inner')
  edit(g, 'b', ['data', 'x'], 3)
  g.command('end-block')
  check('an inner block ending does not close the outer',
    h.entries.length == 2)
  edit(g, 'a', ['data', 'y'], 3)
  g.command('end-block')

  check('nested blocks are one entry', h.entries.length == 3)
  same('...named for the outermost', h.entries[2].desc, 'outer')
  same('...holding every command', h.entries[2].undo.length, 3)

  // A key that was not there is taken out again, not left behind as a null
  await h.undo([''])
  same('undoing it takes all of it back', [xOf(g, 'a'), xOf(g, 'b')], [2, 2])
  check('...a key it made gone again', !('y' in g._resolveComp('a').data))
}


// ---- what an entry holds is its own ----------------------------------------
// A `set` puts its value object into the config.  Were it the entry's own, an
// edit made in place would rewrite what the entry puts back, and an undo that
// lands on a different object -- a later write of the whole lane list replaced
// it -- could never put that right: add lanes, rename one, move a clip, go back
// to the start and forward to the add, and the lane came back renamed.
console.log('\nwhat an entry holds is its own')
{
  const g = graph('a')
  const h = g.sink
  const lanes = () => g._resolveComp('a').data.lanes

  edit(g, 'a', ['data', 'lanes'], [{name: 'L', clips: [{at: 0}]}], 'add lanes')
  edit(g, 'a', ['data', 'lanes', 0, 'name'], 'R', 'rename lane')
  edit(g, 'a', ['data', 'lanes'], [{name: 'R', clips: [{at: 2}]}], 'move clip')
  const [add, rename] = ns(h)

  await h.back(add)
  check('back to the start undoes all three', !live(h) && lanes() === undefined,
    json(lanes()))

  await h.goTo(add)
  same('forward to the add is the lanes as added', lanes(),
    [{name: 'L', clips: [{at: 0}]}])
  await h.goTo(rename)
  same('...then as renamed', lanes(), [{name: 'R', clips: [{at: 0}]}])
}


// ---- a value set ------------------------------------------------------------
// A port on a component is tagged by the port.  A SIBLING set through a
// compound's element -- a keyboard's scale -- belongs to that element's panel,
// which is the element's published state (see App.scopeOf).
console.log('\na value set')
{
  const g = graph('a')
  const h = g.sink

  g.command('set-value', {id: 'a', port: 'freq', start: 1000, end: 500})
  same('a port is tagged by its name', h.entries[0].tags, ['a:inputs/freq'])

  const tuned = hoistConfig({type: 'compound', name: 'Tuned', inputs: {},
    outputs: {}, state: {}, layout: {x: 4, y: 0, width: 4, height: 3},
    ui: [{state: 'at', ui: 'notemask', ref: {id: 'at'}, units: 'px', l: 0,
      t: 0, w: 180, h: 60}],
    data: {graph: {components: {at: configFor('AutoTune')}, connections: []}}},
  'k')
  g.command('add-comp', {id: 'k', config: tuned})

  const scale = () => g._resolveComp('k/at').inputs.scale.value
  const was   = scale()
  const panel = [dataTag('k', 'at')]

  g.command('set-value', {id: 'k', port: 'at', sib: 'scale', start: was,
    end: 'Blues'})
  check('a sibling set reaches the leaf', scale() == 'Blues', scale())
  same('...tagged under the element it went through', h.entries.at(-1).tags,
    ['k:state/at/inputs/scale'])
  check('...so it is in that element\'s panel', h.canUndo(panel))

  await h.undo(panel)
  same('...and undone from there', scale(), was)
}


// ---- a scope takes only its own ------------------------------------------
console.log('\na scope takes only its own')
{
  const g = graph('a', 'b')
  const h = g.sink

  for (const v of [1, 2]) {
    edit(g, 'a', ['data', 'x'], v)
    edit(g, 'b', ['data', 'x'], v * 10)
  }

  let asked = 0
  const ask = () => ++asked

  await h.undo(['a:'], ask)
  same('undo in a takes a\'s latest', [xOf(g, 'a'), xOf(g, 'b')], [1, 20])
  await h.undo(['a:'], ask)
  same('...then its first', [xOf(g, 'a'), xOf(g, 'b')], [0, 20])
  check('...and asks nothing, b having moved nothing of a\'s', !asked)
  check('...and then there is nothing left in a', !h.canUndo(['a:']))
  check('...while b still has both', live(h) == 2 && h.canUndo(['b:']))

  await h.undo([''])
  same('the grid then takes b\'s latest', xOf(g, 'b'), 10)

  // Redo is the order things were undone in, newest first
  await h.redo(['a:'])
  same('redo in a puts back a\'s first undo, the last one taken',
    xOf(g, 'a'), 1)
  await h.redo([''])
  same('...and the grid redoes b, undone after it', xOf(g, 'b'), 20)
  await h.redo([''])
  same('...then a\'s second', xOf(g, 'a'), 2)
  check('...and nothing is left to redo', !h.canRedo(['']))

  await h.undo(['b:'])
  check('an undo makes a redo', h.canRedo(['']))
  edit(g, 'a', ['data', 'x'], 5)
  check('...and a new edit clears it', !h.canRedo(['']) &&
    h.entries.every(e => e.done), json(h.entries.map(e => e.done)))
  same('...keeping everything still done', live(h), 4)
}


// ---- visits ----------------------------------------------------------------
// Opening a panel editor is a visit over its scope.  From the grid the visit is
// ONE step; from the editor each change is its own.
console.log('\nan editor visit')
{
  const g = graph('c5', 'c9')
  const h = g.sink

  edit(g, 'c9', ['data', 'x'], 1)

  const v = h.enter(['c5:'], 'Lanes')
  for (const x of [1, 2, 3]) edit(g, 'c5', ['data', 'x'], x)
  h.leave(v)

  check('each change in it is an entry', h.entries.length == 4)
  check('...of the visit', h.entries.slice(1).every(e => e.visit == v))
  check('...and the one before it of none', h.entries[0].visit == undefined)
  same('the grid names the visit', h.undoDesc(['']), 'Lanes (3 changes)')

  await h.undo(['c5:'])
  same('the editor undoes one at a time', xOf(g, 'c5'), 2)
  await h.undo([''])
  same('...and the grid the rest of the visit at once',
    [xOf(g, 'c5'), xOf(g, 'c9')], [0, 1])
  await h.redo([''])
  same('...and redoes it as it was undone', xOf(g, 'c5'), 2)
  await h.redo(['c5:'])
  same('...leaving the editor\'s own step for the editor', xOf(g, 'c5'), 3)

  const e = h.enter(['c9:'], 'Other')
  h.leave(e)
  check('a visit that did nothing is forgotten', !h.visits.has(e))
}


// ---- ...inside a visit -----------------------------------------------------
// A clip editor's visit sits inside the Lanes editor's.  The grid takes the
// outermost one strictly inside it; Lanes takes the clip session as a step.
console.log('\na visit inside a visit')
{
  const g = graph('c5')
  const h = g.sink
  const c = g._resolveComp('c5')
  c.data = {x: 0, lanes: [{clip: 0}, {clip: 0}, {clip: 0}, {clip: 0}]}

  const lanes = h.enter(['c5:'], 'Lanes')
  edit(g, 'c5', ['data', 'x'], 1)

  const clip = h.enter(['c5:data/lanes/3'], 'Clip')
  check('the clip visit is inside the Lanes one',
    h.visits.get(clip).parent == lanes)
  edit(g, 'c5', ['data', 'lanes', 3, 'clip'], 1)
  edit(g, 'c5', ['data', 'lanes', 3, 'clip'], 2)
  h.leave(clip)
  edit(g, 'c5', ['data', 'x'], 2)
  h.leave(lanes)

  same('each entry is of its innermost visit', h.entries.map(e => e.visit),
    [lanes, clip, clip, lanes])

  await h.undo(['c5:data/lanes/3'])
  same('the clip editor steps its own', c.data.lanes[3].clip, 1)
  await h.redo(['c5:data/lanes/3'])

  await h.undo(['c5:'])
  same('Lanes steps its own latest', [c.data.x, c.data.lanes[3].clip], [1, 2])
  await h.undo(['c5:'])
  same('...then the whole clip session', [c.data.x, c.data.lanes[3].clip],
    [1, 0])
  await h.redo(['c5:'])
  await h.redo(['c5:'])

  same('the grid names the outer visit', h.undoDesc(['']), 'Lanes (4 changes)')
  await h.undo([''])
  same('...and takes all of it', [c.data.x, c.data.lanes[3].clip], [0, 0])
  check('...in one step', !h.canUndo(['']))
}


// ...and a step is named for the visit it IS, not the one its first entry was
// made in: a clip session opened straight away inside Lanes is still a Lanes
// step from the grid
{
  const g = graph('c5')
  const h = g.sink
  g._resolveComp('c5').data = {x: 0, lanes: [{clip: 0}]}

  const lanes = h.enter(['c5:'], 'Lanes')
  const clip  = h.enter(['c5:data/lanes/0'], 'Clip')
  edit(g, 'c5', ['data', 'lanes', 0, 'clip'], 1)
  h.leave(clip)
  edit(g, 'c5', ['data', 'x'], 1)
  h.leave(lanes)

  same('the grid names the outer visit whatever came first',
    h.undoDesc(['']), 'Lanes (2 changes)')
}


// ---- a later change to the same thing ------------------------------------
// A clip edited, the lane list written from the grid, then Ctrl-Z in the clip
// editor.  The clip's inverse was taken before the lane write, so undoing it
// alone would put back what that write replaced.
console.log('\na later change to the same thing')
{
  const setup = () => {
    const g = graph('c5')
    g._resolveComp('c5').data = {lanes: [0, 1, 2, {clip: 0}].map(l =>
      typeof l == 'number' ? {clip: l} : l)}
    const was = snap(g)

    edit(g, 'c5', ['data', 'lanes', 3, 'clip'], 7, 'edit clip')
    edit(g, 'c5', ['data', 'lanes'], [{clip: 9}], 'set lanes')

    return {g, h: g.sink, was}
  }

  {
    const {g, h} = setup()
    const now = snap(g)
    const got = []

    const ok = await h.undo(['c5:data/lanes/3'], (n, list) => {
      got.push(n, list.map(e => e.desc))
      return false
    })

    same('undoing the clip asks about the one after it', got,
      [1, ['set lanes']])
    check('...and Cancel does nothing', !ok && snap(g) == now && live(h) == 2)
  }

  {
    const {g, h, was} = setup()
    const ok = await h.undo(['c5:data/lanes/3'], () => true)

    check('Undo all takes both', ok && !live(h))
    check('...newest first, so the graph is what it was', snap(g) == was,
      snap(g))

    // They went back as one step, so they come back as one
    await h.redo([''])
    check('...and one redo puts both back', live(h) == 2 &&
      json(g._resolveComp('c5').data.lanes) == '[{"clip":9}]',
      json(g._resolveComp('c5').data.lanes))
  }

  {
    // A different component commutes, and never asks
    const g = graph('c5', 'c6')
    edit(g, 'c5', ['data', 'x'], 1)
    edit(g, 'c6', ['data', 'x'], 1)

    let asked = false
    await g.sink.undo(['c5:'], () => asked = true)
    check('another component\'s later edit is not dragged along',
      !asked && xOf(g, 'c6') == 1 && xOf(g, 'c5') == 0)
  }
}


// ---- back to here ----------------------------------------------------------
console.log('\nback to here')
{
  const g = graph('a')
  const h = g.sink
  for (const x of [1, 2, 3, 4]) edit(g, 'a', ['data', 'x'], x)

  const [n1, n2, n3, n4] = ns(h)

  await h.goTo(n2)
  same('going back to an entry undoes everything after it', xOf(g, 'a'), 2)
  same('...leaving those undone in place',
    h.entries.map(e => e.done), [true, true, false, false])

  await h.goTo(n4)
  same('going forward to a greyed one redoes up to it', xOf(g, 'a'), 4)

  await h.goTo(n1)
  await h.goTo(n3)
  same('...and only up to it', [xOf(g, 'a'), live(h)], [3, 3])

  check('an entry that is not there goes nowhere', !await h.goTo(999))

  // The browser's way to the start, which has no entry before it to go to
  await h.back(n2)
  same('back before an entry undoes it and all after it',
    [xOf(g, 'a'), live(h)], [1, 1])
  await h.back(n1)
  same('...and back before the first is the start', xOf(g, 'a'), 0)
  check('...where there is nothing to go back from', !await h.back(n1) &&
    !await h.back(999))
}


// ---- inside a compound, from the root ------------------------------------
// There is one mirror.  An edit inside a compound names it by path, a wire in
// there is held by the compound's graph under its LOCAL ids, and the root
// undoes all of it as it would anything else.
console.log('\ninside a compound, from the root')
{
  const g = worker(new CompGraphHistory())
  g.command('add-comp', {id: 'c', config: {
    type: 'compound', name: 'Voice', inputs: {}, outputs: {}, state: {}, ui: [],
    layout: {x: 0, y: 0, width: 3, height: 2},
    data: {graph: {components: {osc: configFor('PhaseGen')},
      connections: []}}}})
  g.sink.clear()

  const inner = () => g.graph.components.c.data.graph
  const was   = snap(g)

  g.command('add-comp', {id: 'c/flt', config: configFor('FilterSVF')})
  check('a component added by path lands inside the compound',
    !!inner().components.flt && !g.graph.components['c/flt'])
  same('...tagged by its path', g.sink.entries[0].tags, ['c/flt'])

  const wire = {srcID: 'c/osc', srcPort: 'phase', dstID: 'c/flt',
    dstPort: 'audio'}
  g.command('add-con', wire)
  same('a wire in there is held under its local ids', inner().connections,
    [{...wire, srcID: 'osc', dstID: 'flt'}])
  check('...and not at the root', !g.graph.connections.length)

  const at = {...inner().components.flt.layout}
  g.command('mov-comps', {'c/flt': {startX: at.x, startY: at.y,
    endX: at.x + 3, endY: at.y + 1}})
  same('an inner component moves by path',
    [inner().components.flt.layout.x, inner().components.flt.layout.y],
    [at.x + 3, at.y + 1])

  const moved = canon(g)
  g.command('del-comp', 'c/osc')
  check('deleting an inner component takes it',
    !inner().components.osc)
  check('...and its wire', !inner().connections.length)
  same('...as one entry', g.sink.entries.map(e => e.desc),
    ['add FilterSVF', 'connect c/osc.phase->c/flt.audio', 'move',
      'delete PhaseGen'])

  await g.sink.undo([''])
  check('undoing the delete brings both back', canon(g) == moved, canon(g))

  while (g.sink.canUndo(['c/', 'c:'])) await g.sink.undo(['c/', 'c:'])
  check('undoing everything from the compound\'s scope is the original',
    snap(g) == was, snap(g))

  while (g.sink.canRedo([''])) await g.sink.redo([''])
  check('...and redoing it all reproduces the end', !inner().components.osc &&
    !!inner().components.flt && !inner().connections.length &&
    inner().components.flt.layout.x == at.x + 3)

  while (g.sink.canUndo([''])) await g.sink.undo([''])
  check('...and undoing it all from the root is the original again',
    snap(g) == was, snap(g))
}


// ---- a compound's Discard --------------------------------------------------
console.log('\na compound\'s Discard')
{
  const g = graph('a')
  g.command('add-comp', {id: 'c', config: {
    type: 'compound', name: 'Box', inputs: {}, outputs: {}, state: {}, ui: [],
    layout: {x: 4, y: 0, width: 3, height: 2},
    data: {graph: {components: {}, connections: []}}}})
  g.sink.clear()
  const h = g.sink

  edit(g, 'a', ['data', 'x'], 1)
  const was = snap(g)

  const v = h.enter(['c/', 'c:'], 'Box')
  g.command('add-comp', {id: 'c/f', config: leaf('FilterSVF', {x: 0})})
  edit(g, 'c/f', ['data', 'x'], 5)
  check('the visit is dirty', h.dirty(v))

  await h.undoVisit(v)
  h.leave(v)
  check('Discard puts the compound back', snap(g) == was, snap(g))
  check('...and leaves what came before', xOf(g, 'a') == 1 && live(h) == 1)
  check('...and the visit clean', !h.dirty(v))
}


// ---- across a reload -------------------------------------------------------
// The history is saved with the session and loaded against the graph it was
// made on.  A visit open at the save is a closed one after it.
console.log('\nacross a reload')
{
  const g = graph('a', 'b')
  const h = g.sink

  edit(g, 'a', ['data', 'x'], 1)
  const v = h.enter(['b:'], 'B')
  edit(g, 'b', ['data', 'x'], 1)
  edit(g, 'b', ['data', 'x'], 2)

  // Parsed afresh for each load, as a session read back from storage is
  const text    = json(h)
  const saved   = JSON.parse(text)
  const project = JSON.parse(snap(g))

  check('the visit open at the save is saved closed',
    saved.visits.length == 1 && saved.visits[0].open === false)

  const g2 = new CompGraphHistory()
  g2.load(JSON.parse(json(project)))
  check('loading a graph records nothing', !g2.sink.entries.length)
  g2.sink.load(saved)

  same('the entries come back', ns(g2.sink), ns(h))
  check('...with no visit open', !g2.sink.open.length)

  await g2.sink.undo([''])
  same('the grid takes the visit as one step', xOf(g2, 'b'), 0)
  await g2.sink.undo([''])
  same('...and then what was before it', xOf(g2, 'a'), 0)
  await g2.sink.redo([''])
  same('...and redoes', xOf(g2, 'a'), 1)

  edit(g2, 'a', ['data', 'x'], 3)
  check('a new entry after the reload is numbered on',
    g2.sink.entries.at(-1).n == saved.nextN,
    `${g2.sink.entries.at(-1).n} after ${saved.nextN}`)

  // A saved entry whose visit went missing is still a step
  const lost = {...JSON.parse(text), visits: []}
  const g3 = new CompGraphHistory()
  g3.load(JSON.parse(json(project)))
  g3.sink.load(lost)
  await g3.sink.undo([''])
  same('an entry whose visit is gone is undone on its own', xOf(g3, 'b'), 1)

  h.leave(v)
}


// ---- what is kept ----------------------------------------------------------
console.log('\nwhat is kept')
{
  const g = graph('a')
  const h = g.sink
  const big = c => c.repeat(1e6)

  // An entry holds both ways of what it did: the first, of a key not there
  // yet, a `del` and the blob, and each after it the blob before and the new
  const made = []
  for (const c of 'abcdef') {
    edit(g, 'a', ['data', 'blob'], big(c))
    made.push(h.entries.at(-1).n)
  }

  const total = h.entries.reduce((s, e) => s + e.size, 0)
  check('the entries kept fit the budget', total <= 4 << 20, `${total} bytes`)
  check('...and one more would not', 4 << 20 < total + h.entries[0].size)
  const kept = ns(h)
  same('...the oldest dropped first', kept, made.slice(-kept.length))

  while (h.canUndo([''])) await h.undo([''])
  same('undoing all that is left reaches the oldest kept',
    g._resolveComp('a').data.blob[0], 'abcdef'[made.indexOf(kept[0]) - 1])

  edit(g, 'a', ['data', 'blob'], 'x'.repeat(5 << 20))
  edit(g, 'a', ['data', 'blob'], 'y')
  check('an entry past the budget alone is still kept',
    h.entries.length == 1 && (5 << 20) < h.entries[0].size)
}


// ---- what records nothing --------------------------------------------------
console.log('\nwhat records nothing')
{
  const g = graph('a')
  const h = g.sink

  g.command('begin-transient')
  g.command('begin-block', 'drag')
  edit(g, 'a', ['data', 'x'], 1)
  g.command('end-block')
  g.command('end-transient')
  check('a transient edit applies', xOf(g, 'a') == 1)
  check('...and records nothing', !h.entries.length && !h.making)

  edit(g, 'a', ['data', 'x'], 2)
  check('...and leaves no block open behind it', h.entries.length == 1)

  g.command('begin-load')
  g.command('add-comp', {id: 'b', config: leaf('FilterSVF', {x: 0})})
  g.command('end-load')
  check('commands inside a load record nothing', h.entries.length == 1)

  g.load({components: {z: leaf('FilterSVF', {x: 0})}, connections: []})
  check('...nor does a load itself', h.entries.length == 1)
}



// ---- one step at a time ----------------------------------------------------
// The app's history sends to the worker and hears back later, so a step is in
// flight until its echo lands.  A second Ctrl-Z in that window must not pick
// the same entry again.
console.log('\none step at a time')
{
  const g = graph('a')
  const h = g.sink
  edit(g, 'a', ['data', 'x'], 1)
  edit(g, 'a', ['data', 'x'], 2)

  const sent = []
  h.send = (cmd, data) => sent.push([cmd, data])
  h.undo([''])
  const again = await h.undo([''])
  check('a second undo while one is on its way does nothing', again === false &&
    sent.filter(([c]) => c == 'begin-undo').length == 1)

  for (const [cmd, data] of sent) g.command(cmd, JSON.parse(json(data ?? null)))
  check('...and once it lands the next one goes', xOf(g, 'a') == 1 &&
    h.entries.filter(e => e.done).length == 1)
}


// ---- visits shared and kept ------------------------------------------------
console.log('\nvisits shared and kept')
{
  const g = graph('a')
  const h = g.sink

  // A panel and the editor in it open the same scope: one visit, lasting as
  // long as the last of them
  const panel  = h.enter(['a:'], 'A')
  const editor = h.enter(['a:'], 'edit a')
  check('the same scope is the same visit', panel == editor)
  h.leave(editor)
  check('...open while the panel is', h.open.includes(panel))

  // The clip editor that replaces the lane editor nests inside the panel's
  const clip = h.enter(['a:data/lanes/0'], 'clip')
  edit(g, 'a', ['data', 'lanes'], [{name: 'k'}])
  edit(g, 'a', ['data', 'lanes', 0, 'name'], 'kick')
  h.leave(clip)
  edit(g, 'a', ['data', 'x'], 5)
  h.leave(panel)
  same('...so the grid takes the whole panel as one step', h.undoDesc(['']),
    'A (3 changes)')

  // A wipe while an editor is open keeps its visit, and hands none of its ids
  // out again
  const open = h.enter(['a:'], 'A')
  h.clear()
  const next = h.enter(['b:'], 'B')
  check('a wipe keeps the visit open now', h.open.includes(open))
  check('...and does not hand its id out again', next != open)
}


// ---- the browser narrowed to one editor ------------------------------------
// A click steps in what is shown: going back to an entry of one component's
// undoes only that component's after it, and one elsewhere that touched the
// same thing is asked about rather than taken silently
console.log('\nthe browser narrowed to one editor')
{
  const g = graph('a', 'b')
  const h = g.sink
  edit(g, 'a', ['data', 'x'], 1)
  edit(g, 'b', ['data', 'x'], 1)
  edit(g, 'a', ['data', 'x'], 2)
  edit(g, 'b', ['data', 'x'], 2)

  await h.goTo(h.entries[0].n, ['a:'])
  check('back to a\'s first undoes only a\'s after it',
    xOf(g, 'a') == 1 && xOf(g, 'b') == 2)

  await h.goTo(h.entries[2].n, ['a:'])
  check('...and forward redoes only a\'s', xOf(g, 'a') == 2 && xOf(g, 'b') == 2)

  // A whole-component write from elsewhere after the one to go back past
  edit(g, 'a', ['data', 'x'], 3)
  const n = h.entries.at(-1).n
  edit(g, 'a', ['data'], {x: 9, y: 9}, 'replace')

  let asked = null
  const ok = await h.back(n, ['a:data/x'], (k, list, undo) => {
    asked = [k, undo]
    return false
  })
  same('...and a later write elsewhere to the same thing is asked about',
    asked, [1, true])
  check('...Cancel leaving everything', !ok && xOf(g, 'a') == 9)
  same('...that write kept whole, being smaller', h.entries.at(-1).tags,
    ['a:data'])

  await h.back(n, ['a:data/x'], () => true)
  check('...Undo all taking both', xOf(g, 'a') == 2)
}

// ---- provisional groups -----------------------------------------------------
// A gesture that only knows at the end whether it was anything -- a wire pulled
// off a port, a table taken up, a wheel turned -- is held: committed as ONE
// step, or cancelled leaving no trace (see History.hold).  A group takes only
// what lands in its scope.
console.log('\nprovisional groups')
{
  const g = graph('a', 'b')
  const h = g.sink
  const at = ['data', 'x']

  const id = h.hold(['a:'], 'wheel')
  for (const v of [1, 2, 3]) edit(g, 'a', at, v)
  check('a hold takes the edits in its scope', xOf(g, 'a') == 3 &&
    !h.entries.length && h.holds[0]?.undo.length == 3)

  edit(g, 'b', at, 7, 'midi')
  same('an edit elsewhere mid-gesture is its own step',
    h.entries.map(e => e.desc), ['midi'])
  check('...and not in the group', h.holds[0]?.undo.length == 3)

  h.release(id, true)
  check('committed, it is one step', !h.holds.length && h.entries.length == 2)
  same('...named for the hold', h.entries[1].desc, 'wheel')

  await h.undo(['a:'])
  same('undoing it goes back to where the gesture started', xOf(g, 'a'), 0)
  await h.redo(['a:'])
  same('...and a redo to where it ended', xOf(g, 'a'), 3)
  same('...leaving the other step alone', xOf(g, 'b'), 7)
}

{
  // Cancelled: played back quietly, leaving nothing on either list
  const g = graph('a')
  const h = g.sink
  const was = snap(g)

  const id = h.hold(['a:'], 'pull wire')
  edit(g, 'a', ['data', 'x'], 1)
  edit(g, 'a', ['data', 'y'], 2)
  check('an explicit hold takes the edits in its scope',
    !h.entries.length && h.holds[0]?.undo.length == 2)

  h.release(id, false)
  check('cancelled, it puts the document back', snap(g) == was)
  check('...leaving nothing to undo or redo',
    !h.entries.length && !h.holds.length && !h.canRedo(['']))

  // Committed, it is called what the gesture turned out to be
  const id2 = h.hold(['a:'], 'pull wire')
  edit(g, 'a', ['data', 'x'], 1)
  h.release(id2, true, 'disconnect')
  same('committed with a name, the step is called that',
    h.entries.map(e => e.desc), ['disconnect'])

  const id3 = h.hold(['a:'], 'pull wire')
  edit(g, 'a', ['data', 'x'], 2)
  h.release(id3, true)
  same('...and without one, what the hold was opened as',
    h.entries.at(-1).desc, 'pull wire')
}

{
  // A step taken while a group is open on what it touches, which is settled
  // before the step is picked
  const g = graph('a', 'b')
  const h = g.sink
  edit(g, 'a', ['data', 'x'], 1, 'first')

  // Soft: a table taken up, nothing the user did yet
  h.hold(['a:'], 'take', true)
  edit(g, 'a', ['data', 'x'], 9)
  await h.undo([''])
  check('an undo cancels a soft hold on the same thing, then steps',
    !h.holds.length && xOf(g, 'a') == 0, `x ${xOf(g, 'a')}`)
  check('...leaving no step of it', h.entries.length == 1 &&
    !h.entries[0].done)
  await h.redo([''])

  // An explicit hold is what was done: committed first, and then the step
  h.hold(['a:'], 'gesture')
  edit(g, 'a', ['data', 'x'], 5)
  await h.undo([''])
  check('an undo commits an explicit hold on the same thing',
    !h.holds.length && h.entries.some(e => e.desc == 'gesture'))
  same('...and that is the step it undoes', xOf(g, 'a'), 1)

  // Whatever that step undid, what is still done must describe the document:
  // undoing everything left has to reach the start
  while (h.canUndo([''])) await h.undo([''])
  same('...and undoing everything after it reaches the start', xOf(g, 'a'), 0)

  // A group elsewhere is not in the way
  const g2 = graph('a', 'b')
  const h2 = g2.sink
  edit(g2, 'a', ['data', 'x'], 1)
  const other = h2.hold(['b:'], 'take', true)
  await h2.undo(['a:'])
  check('a hold elsewhere survives an undo',
    h2.holds.length == 1 && h2.holds[0].id == other && xOf(g2, 'a') == 0)
}


// ---- what a delete keeps ----------------------------------------------------
// A deleted component is stored as a save stores it, and no more: the worker
// builds the rest back from the class (see CompGraphHistory `kept`).
console.log('\nwhat a delete keeps')
const underscored = v => /"_/.test(json(v))

{
  const g = graph()
  const h = g.sink
  const stored = () => h.entries.at(-1).undo[0][1].config

  const cfg = leaf('FilterSVF', {x: 3, lanes: [1, 2]})
  cfg.inputs.freq = {...cfg.inputs.freq, value: 440, mod: 0.5, _index: 12}
  cfg._cache = {big: true}
  g.command('add-comp', {id: 'f', config: cfg})
  g.sink.clear()
  const full = JSON.parse(json(g.graph.components.f))
  g.command('del-comp', 'f')

  const kept = stored()
  check('a class component keeps no face, ports or controls',
    !kept.ui && !kept.outputs && !kept.controls && !kept.cat, json(kept).length +
    ` bytes of ${json(full).length}`)
  same('...keeps its data', kept.data, {x: 3, lanes: [1, 2]})
  same('...and what each input OWNS, nothing it declares',
    kept.inputs.freq, {value: 440, mod: 0.5})
  check('...only for inputs that own something',
    Object.values(kept.inputs).every(p =>
      Object.keys(p).every(k => OWNED.includes(k))))
  check('...and no `_` keys', !underscored(kept))
  same('...and where it sat', kept.layout, full.layout)

  await h.undo([''])
  const back = g.graph.components.f
  check('put back, the worker rebuilds it',
    back.inputs.freq.value == 440 && back.inputs.freq.mod == 0.5 &&
    !!back.outputs && !!back.ui?.length)
}

{
  // A compound as the file stores it: the face's declarations, what its inputs
  // own, and its leaves slim the same way
  const g = graph()
  const h = g.sink
  const box = hoistConfig({type: 'compound', name: 'Box', inputs: {},
    outputs: {}, state: {}, layout: {x: 4, y: 0, width: 4, height: 3},
    ui: [{input: 'freq', ui: 'knob', ref: {id: 'f', port: 'freq'},
      units: 'px', l: 0, t: 0, w: 40, h: 40}],
    data: {graph: {components: {f: leaf('FilterSVF', {x: 1})},
      connections: []}}}, 'k')
  box.inputs.freq.value = 300
  g.command('add-comp', {id: 'k', config: box})
  g.sink.clear()
  const was = canon(g)
  g.command('del-comp', 'k')

  const kept = h.entries.at(-1).undo[0][1].config
  const inner = kept.data.graph.components.f
  check('a compound keeps its face', kept.ui?.length == 1)
  same('...its inputs\' type and what they own', kept.inputs.freq,
    {type: box.inputs.freq.type, value: 300})
  check('...nothing it publishes', !kept.pub &&
    Object.values(kept.state).every(v => !Object.keys(v).length))
  check('...its leaves as slim as any', !inner.ui && !inner.outputs &&
    json(inner.data) == '{"x":1}')
  check('...and no `_` keys', !underscored(kept))

  await h.undo([''])
  check('put back, the hoist gives it its face again', canon(g) == was)
}

{
  // A linked one is its reference and what the instance set on it
  const g = graph()
  const h = g.sink
  const ref = {type: 'compound', ref: {lib: 'mine', name: 'Box'}, name: 'Box 2',
    layout: {x: 1, y: 2, width: 4, height: 3},
    inputs: {freq: {type: 'signal', min: 20, max: 20000, value: 300}},
    outputs: {audio: {type: 'audio'}}, state: {}, ui: [{input: 'freq',
      ui: 'knob', units: 'px', l: 0, t: 0, w: 40, h: 40}]}
  g.command('add-comp', {id: 'r', config: ref})
  g.sink.clear()
  const full = JSON.parse(json(g.graph.components.r))
  g.command('del-comp', 'r')

  same('a linked compound keeps its reference and what it set',
    h.entries.at(-1).undo[0][1].config, JSON.parse(json(refConfig(full))))
}


// ---- what the mirror records ------------------------------------------------
// The caller's inverse, leaned both ways: a whole lane list remembered as the
// start of a point drag is kept as that point, and a step through it lands
// exactly (see CompGraphHistory.onEdit)
console.log('\nwhat the mirror records')
{
  const g = graph('a')
  const h = g.sink
  const at = ['data', 'lanes']
  const lanes = [0, 1, 2].map(n => ({name: 'L' + n, clips: [{at: n,
    points: Array.from({length: 50}, (_, i) => ({t: i / 49, v: n}))}]}))
  g._resolveComp('a').data = {lanes: copy(lanes)}
  const was = snap(g)

  const moved = copy(lanes)
  moved[2].clips[0].points[7].v = 0.5
  const pt = [...at, 2, 'clips', 0, 'points', 7, 'v']

  g.command('edit', {id: 'a', patch: [['set', at, moved]],
    inverse: [['set', at, lanes]], desc: 'move point'})
  const e = h.entries[0]

  same('a whole list sent to move a point is kept as that point',
    e.undo, [['edit', {id: 'a', patch: [['set', pt, 2]],
      inverse: [['set', pt, 0.5]]}]])
  same('...tagged by it', e.tags, [dataTag('a', undefined, pt)])
  check('...a few bytes of the list', e.size < 200,
    `${e.size} bytes of ${json(lanes).length}`)

  const now = snap(g)
  await h.undo([''])
  check('undoing it puts the list back exactly', snap(g) == was)
  await h.redo([''])
  check('...and a redo moves it again', snap(g) == now)
  same('...the redo leaned the same way', e.redo, [['edit', {id: 'a',
    patch: [['set', pt, 0.5]], inverse: [['set', pt, 2]]}]])

  // The list laid down where there was none, then an op on it, undone by the
  // list it was -- one object for both, as FrameEditor.setDoc sends it and a
  // structured clone keeps it
  const frames = [{kind: 'sine'}]
  g.command('edit', {id: 'a', patch: [['set', ['data', 'frames'], frames],
    ['ins', ['data', 'frames', 1], {kind: 'saw'}]],
  inverse: [['set', ['data', 'frames'], frames]], desc: 'add frame'})
  same('a list laid down and then edited lands once',
    g._resolveComp('a').data.frames, [{kind: 'sine'}, {kind: 'saw'}])
  same('...and is a step', h.entries.at(-1).desc, 'add frame')

  // Only what the caller said: an edit that brings no inverse can put nothing
  // back, and nothing is read from the config to make one up
  g.command('edit', {id: 'a', patch: [['set', ['data', 'x'], 1]]})
  same('the inverse is the caller\'s, not the config\'s',
    h.entries.at(-1).undo[0][1].patch, [])
}

{
  // Random edits through the mirror, half as the end set whole and half as
  // minimal ops, each under a whole start: every step back and forth is the
  // document as it was at that point
  const g = graph('a')
  const h = g.sink
  const doc = () => g._resolveComp('a').data.doc
  g._resolveComp('a').data = {doc: randomEdit().was}

  const states = [copy(doc())]
  for (let i = 0; i < 60; i++) {
    const was = copy(doc())
    const now = copy(was)
    const ops = []
    for (let n = 1 + Math.floor(rng() * 4); n; n--) {
      const op = randomOp(now)
      Patch.apply(now, copy([op]))
      ops.push(op)
    }

    const patch = rng() < 0.5 ? [['set', ['data', 'doc'], now]]
      : ops.map(([t, p, v]) => [t, ['data', 'doc', ...p], v])
    g.command('edit', {id: 'a', patch: copy(patch),
      inverse: [['set', ['data', 'doc'], was]]})

    // An edit that changed nothing is no step
    if (states.length <= h.entries.length) states.push(copy(doc()))
  }

  let bad = 0
  const steps = live(h)
  for (let i = steps; h.canUndo(['']); i--) {
    await h.undo([''])
    if (!eqv(doc(), states[i - 1])) bad++
  }
  for (let i = 0; h.canRedo(['']); i++) {
    await h.redo([''])
    if (!eqv(doc(), states[i + 1])) bad++
  }

  check(`${steps} random leaned edits undo and redo exactly through the mirror`,
    !bad && eqv(doc(), states.at(-1)), `${bad} bad`)
}


// ---- what a view sends ------------------------------------------------------
// A view previews to the worker alone and commits with the state its gesture
// started at (see ui/editHost.js): nothing is put back first, nothing tracked
console.log('\nwhat a view sends')
{
  const g = graph('a')
  const h = g.sink
  const pts = Array.from({length: 20}, (_, i) => ({t: i, v: i}))
  const end = [...pts, {t: 20, v: 20}]
  end[1] = {t: 1, v: 8}
  g._resolveComp('a').data = {pts: copy(pts), x: 0}

  const sent = [], heard = []
  const view = {...editHost.methods, editHost: null, editID: 'a',
    editPort: undefined, $root: {
      engine: {previewEdit: (id, patch) => heard.push(patch)},
      command: (cmd, data) => {sent.push([cmd, data]); g.command(cmd, data)},
    }}

  view.hostPreview([['set', ['data', 'pts', 1], 9]])
  view.hostPreview([['set', ['data', 'pts'], end]])
  check('the previews reach the worker and not the copy', heard.length == 2 &&
    json(g._resolveComp('a').data.pts) == json(pts) && !sent.length)

  view.hostEdit([['set', ['data', 'pts'], end]],
    [['set', ['data', 'pts'], pts]], 'drag points')
  same('the commit is the patch and the start, as the view gave them',
    sent.map(([cmd, {patch, inverse, desc}]) => [cmd, patch, inverse, desc]),
    [['edit', [['set', ['data', 'pts'], end]], [['set', ['data', 'pts'], pts]],
      'drag points']])
  same('...and what is recorded is what differs',
    h.entries.map(e => e.undo[0][1]), [{id: 'a', patch: [['set',
      ['data', 'pts', 1, 'v'], 1], ['del', ['data', 'pts', 20]]],
    inverse: [['set', ['data', 'pts', 1, 'v'], 8],
      ['ins', ['data', 'pts', 20], {t: 20, v: 20}]]}])

  view.hostEditAt(['data', 'x'], 5, 0, 'x')
  same('one value at one path is set and undone by what it was',
    h.entries.at(-1).undo[0][1].patch, [['set', ['data', 'x'], 0]])
  sent.length = 0
  view.hostEditAt(['data', 'x'], 5, 5, 'x')
  check('...and nothing is sent when it is already that', !sent.length)
}

done('history')
