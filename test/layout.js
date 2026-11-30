// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Where a component sits and how big it is: one key, and it does not cross to
// the audio thread.
//
// It used to be four fields folded in beside the ports, which put a layout
// question in front of the one layer that has never seen a face -- the schema,
// which both threads build -- and it answered 3x2.  Anything arriving without a
// size got that box whatever its face said, and an upgraded component always
// arrives without one, since `retire` drops the old class's (see the MixPan
// that started this).
//
// So: the box is `comp.layout`, it is filled from the FACE where a component
// has none of its own, and it stays on this side.  The worker sequences the
// two commands that change it -- the UI reads its own graph back out of the
// echo, so they have to keep their place in that stream -- but holds no box and
// reads none, and the sender hands its own back as the echo lands.
//
//   node test/layout.js      (regenerate test/.work first: test/build.sh)
import {join} from 'path'
import {installGlobals, WORK} from './lib/harness.js'
import {check, same, done} from './lib/check.js'

await installGlobals()

const w = p => join(WORK, p)
const {layoutOf, layoutFor, moveTo, sizeTo, layoutTree, applyLayout} =
  await import(w('engine/layout.js'))
const {schemaOnly, buildFace, configFor} = await import(w('engine/faces.js'))
const {buildConfig} = await import(w('engine/strips.js'))
const {upgradeConfig} = await import(w('engine/upgrade.js'))
const {default: Patch} = await import(w('engine/Patch.js'))
const {default: CompGraphHistory} =
  await import(w('engine/CompGraphHistory.js'))


// ---- the accessor --------------------------------------------------------
{
  // A config that has never been laid out has no box, and every reader would
  // otherwise have to say so itself
  same('a config with no box reads as empty', layoutOf({}), {})
  same('...and so does nothing at all', layoutOf(undefined), {})
  check('reading does not create one', {}.layout === undefined)

  const comp = {}
  moveTo(comp, 3, 4)
  same('a move makes one', comp.layout, {x: 3, y: 4})
  sizeTo(comp, 2, 5)
  same('...and a resize fills the rest', comp.layout, {x: 3, y: 4,
    width: 2, height: 5})

  check('the same object each time', layoutFor(comp) === comp.layout)
}


// ---- the box comes from the face -----------------------------------------
{
  const laid = (type, data) => {
    const config = configFor(type, data)
    return `${config.layout.width}x${config.layout.height}`
  }

  same('a fresh component is the size its face was designed at',
    laid('FilterSVF'), laid('FilterSVF'))

  // The case this whole change came out of: an upgraded Mix Pan 4 arrives with
  // no box at all, and takes its face's width and its strip count's height.
  // Built the way a load builds it -- the schema first, then the face over it
  // (see strips.buildConfig, CompGraphHistory.onAddComponent).
  const mix = buildConfig('MixPan', {strips: 4})
  buildFace('MixPan', mix)
  same('one with no box takes the face\'s, grown to its count',
    `${mix.layout.width}x${mix.layout.height}`, laid('MixPan', {strips: 4}))

  // ...and what was DRAGGED is never overwritten by a load
  const held = {type: 'Curve', layout: {x: 9, y: 9, width: 7, height: 3}}
  buildFace('Curve', held)
  same('a stored box is left alone',
    [held.layout.x, held.layout.width, held.layout.height], [9, 7, 3])

  // A class with no resize grip has no dragged size to keep, so the face
  // corrects it -- but where it SITS is still the instance's.  1x2 is what the
  // note migration wrote into every Note Split it inserted; the face says 1x1.
  const stale = {type: 'NoteSplit', layout: {x: 9, y: 9, width: 1, height: 2}}
  buildFace('NoteSplit', stale)
  same('...but a stale size on a fixed one is not',
    [stale.layout.x, stale.layout.width, stale.layout.height], [9, 1, 1])
}


// ---- it does not cross ---------------------------------------------------
{
  const sent = schemaOnly(configFor('FilterSVF'))
  check('the box is not in what the worker is sent',
    sent.layout === undefined)

  // A compound keeps its own face -- there is no class to lay one out from --
  // but not its box
  const comp = {type: 'compound', layout: {x: 1, y: 2, width: 3, height: 4},
    ui: [{ui: 'knob', input: 'x'}], inputs: {}, outputs: {}, state: {},
    data: {graph: {components: {f: configFor('FilterSVF')}, connections: []}}}

  const box = schemaOnly(comp)
  check('a compound keeps its face', box.ui?.length == 1)
  check('...and loses its box like anyone else', box.layout === undefined)
  check('...as do its leaves',
    box.data.graph.components.f.layout === undefined)

  // So a patch naming `layout` has nothing to land on over there.  This is the
  // one that got through: the face editor resized a compound with an `edit`,
  // which the worker applies to its own copy, and `Patch.apply` threw on the
  // key schemaOnly had just taken off -- before the echo, so the face resized
  // on screen with nothing on the undo stack (Joseph, 2026-09-17).
  let threw = false
  try {Patch.apply(box, [['set', ['layout', 'width'], 6]])}
  catch (e) {threw = true}
  check('a patch naming the box cannot be applied there', threw)
}


// ---- ...so a box change is a command, not an edit ------------------------
//
// `rsz-comp`, which the worker sequences and ignores (AudioGraph.rszComponent)
// and the UI applies from the echo.  A compound's own face is resized from
// INSIDE it, by the compound's path (see App.resizeActiveFace) -- and undone
// from there, where the Ctrl-Z of the face just resized is pressed.
{
  const face = {type: 'compound', layout: {x: 5, y: 6, width: 4, height: 3},
    inputs: {}, outputs: {}, state: {}, ui: [],
    data: {graph: {components: {f: configFor('FilterSVF')}, connections: []}}}

  const g = new CompGraphHistory()
  g.command('add-comp', {id: 'face', config: face})
  g.sink.clear()
  const box  = () => g.graph.components.face.layout
  const leaf = () => g.graph.components.face.data.graph.components.f.layout

  // Standing in the compound, as App.enterCompound opens it (see gridScope)
  const inside = ['face/', 'face:']
  const visit  = g.sink.enter(inside, 'face')

  g.command('rsz-comp',
    {id: 'face', width: 7, height: 5, oldWidth: 4, oldHeight: 3})
  same('the face resizes from inside itself', [box().width, box().height],
    [7, 5])
  same('...and does not move', [box().x, box().y], [5, 6])

  g.sink.undo(inside)
  same('...and undo inside it puts the size back',
    [box().width, box().height], [4, 3])

  // A leaf is addressed by its path, from the root mirror
  g.command('rsz-comp', {id: 'face/f', width: 2, height: 2, oldWidth: 3,
    oldHeight: 2})
  same('a leaf resizes by path', [leaf().width, leaf().height], [2, 2])
  check('...and is a step of the compound', g.sink.canUndo(inside))

  g.sink.leave(visit)
}


// ---- ...so the sender hands it back --------------------------------------
//
// By PATH, because a compound rides up as one enriched add-comp with every
// leaf nested inside it, and each of those has a box of its own.  A leaf whose
// box was lost draws at the origin in the sub-editor, on top of its neighbours.
{
  const leaf = (x, y) => ({type: 'FilterSVF', layout: {x, y, width: 2, height: 1}})

  const config = {type: 'compound', layout: {x: 5, y: 6, width: 4, height: 3},
    inputs: {}, outputs: {}, state: {}, ui: [],
    data: {graph: {components: {
      a: leaf(1, 1),
      b: leaf(3, 1),
      deep: {type: 'compound', layout: {x: 0, y: 4, width: 2, height: 2},
        inputs: {}, outputs: {}, state: {}, ui: [],
        data: {graph: {components: {c: leaf(7, 7)}, connections: []}}},
    }, connections: []}}}

  const kept = layoutTree(config)

  same('every box, by the path its component answers to',
    Object.keys(kept).sort(), ['', 'a', 'b', 'deep', 'deep/c'])

  // What comes home: the same tree, with every box stripped on the way down
  const home = schemaOnly(JSON.parse(JSON.stringify(config)))
  check('...none of which came home',
    Object.keys(layoutTree(home)).length == 0)

  applyLayout(home, kept)

  const at = p => p.split('/').filter(Boolean)
    .reduce((c, id) => c.data.graph.components[id], home).layout

  same('the compound has its box back', [at('').x, at('').width], [5, 4])
  same('...and each leaf has its own', [at('a').x, at('b').x], [1, 3])
  same('...however deep it sits', [at('deep/c').x, at('deep/c').y], [7, 7])

  check('the very same objects, not copies', at('a') === kept.a)

  // A component the worker made on its own -- an expansion the UI never sent
  // -- has no tree waiting for it, and is left to its face (see App.keepLayout,
  // which looks one up by the id the echo arrives under and finds nothing)
  const alone = {type: 'FilterSVF'}
  applyLayout(alone, undefined)
  check('one nobody kept a box for is left alone', alone.layout === undefined)

  // ...and so is a leaf the tree says nothing about, which is what an added
  // strip's component is
  const added = {type: 'FilterSVF'}
  applyLayout(added, {a: {x: 1, y: 1}})
  check('...as is one the tree does not name', added.layout === undefined)
}


// ---- nothing left without a box ------------------------------------------
//
// A box with no width reaches the DOM as `<rect width="NaN">` and takes the
// whole grid with it, so the last resort matters: a compound has no class to
// lay a face out from, and a library reference that cannot be expanded has no
// entry to take a size from either.
{
  const {buildFaces} = await import(w('engine/faces.js'))

  const missing = {type: 'compound', ref: {lib: 'nope', name: 'gone'},
    layout: {x: 8, y: 9}, inputs: {}, outputs: {}}

  buildFaces(missing)

  same('a compound keeps where it was put',
    [missing.layout.x, missing.layout.y], [8, 9])
  check('...and is given a size to draw at',
    Number.isFinite(missing.layout.width) &&
    Number.isFinite(missing.layout.height))

  // ...and its internals, wherever they came from
  const local = {type: 'compound', inputs: {}, outputs: {},
    data: {graph: {components: {f: {type: 'FilterSVF'}}, connections: []}}}

  buildFaces(local)
  const finite = at => ['x', 'y', 'width', 'height']
    .every(k => Number.isFinite(at[k]))

  check('a local one too', finite(local.layout))
  check('...and every leaf inside it',
    finite(local.data.graph.components.f.layout))
}


// ---- an older project ----------------------------------------------------
{
  const old = {type: 'FilterSVF', x: 3, y: 4, width: 2, height: 5,
    inputs: {freq: {value: 800}}}

  upgradeConfig(old)

  same('the four fields move into the key', old.layout,
    {x: 3, y: 4, width: 2, height: 5})
  check('...and are gone from where they were',
    old.x === undefined && old.width === undefined)
  check('nothing else is touched', old.inputs.freq.value == 800)

  const twice = JSON.stringify(old)
  upgradeConfig(old)
  check('a second pass changes nothing', twice == JSON.stringify(old))

  // Nested, since a compound's internals are configs like any other
  const box = {type: 'compound', x: 1, y: 1, inputs: {}, outputs: {},
    data: {graph: {components: {f: {type: 'FilterSVF', x: 2, y: 2}},
      connections: []}}}

  upgradeConfig(box)
  same('a compound and its leaves both move',
    [box.layout.x, box.data.graph.components.f.layout.x], [1, 2])
}


done('layout')
