// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A curve has ONE stored shape.
//
// It used to have two: `data.points`, which the DSP and the face element read,
// and `data.frames`, the document the panel laid down beside it the first time
// one was opened.  Only the panel wrote both.  So a drag on the face moved the
// polyline alone, an undo put back whichever of them the edit had touched, and
// the two views of the same curve drew different shapes -- across a reload,
// since both were in the file (Joseph, 2026-09-05).
//
// The document is what was authored and the polyline is a render of it, so the
// polyline is stored nowhere: `Curve.onEdit` and `Map.onEdit` render it per edit
// and the face element renders it to draw.  That is what makes the two views
// agree by construction rather than by being kept in step -- there is nothing to
// keep in step.
//
// Which is the whole of what this checks, from both ends: no edit leaves a
// second shape anywhere (the file, an inverse, a preview), and an undo of one
// moves what every reader reads -- a dragged one included, back to where the
// drag started.
//
//   node test/curvedoc.js       (regenerate test/.work first: test/build.sh)
import {installGlobals, WORK} from './lib/harness.js'
import {join} from 'path'
import {check, done} from './lib/check.js'

await installGlobals()

const w = p => join(WORK, p)
const {default: CompGraphHistory} = await import(w('engine/CompGraphHistory.js'))
const {default: Curve} = await import(w('audio/Curve.js'))
const {docPoints, docOf} = await import(w('engine/frameDoc.js'))
const {sampleCurve}    = await import(w('algo/CurveShape.js'))
const {default: Patch} = await import(w('engine/Patch.js'))
// The panel's own scope and the gesture snapshot are UI modules, which the work
// tree does not mirror -- they are taken from src, as the app runs them
const {default: editHost}  = await import('../src/ui/editHost.js')
const {default: docEditor} = await import('../src/ui/docEditor.js')
const {gestureSnap, gestureInverse, restoreOps} = await import('../src/ui/gestureSnap.js')
const {appRoot}        = await import('./lib/appRoot.js')
const {upgradeConfig}  = await import(w('engine/upgrade.js'))

const json = v => JSON.stringify(v)
const same = (name, got, want) =>
  check(name, json(got) == json(want), json(got))

// Two shapes that are nothing like each other, so a view drawing the wrong one
// cannot pass by looking similar
const RAMP = [{t: 0, v: 0}, {t: 1, v: 1}]
const DIP  = [{t: 0, v: 1}, {t: 0.5, v: 0}, {t: 1, v: 1}]

const drawn  = points => [{kind: 'spline', points}]
const curveCfg = () => ({type: 'Curve', x: 0, y: 0, data: {frames: drawn(RAMP)}})

// The graph the UI keeps, which is what an edit and an undo both go through
// (see engine/CompGraphHistory.js)
const uiGraph = () => {
  const g = new CompGraphHistory()
  g.command('add-comp', {id: 'crv', config: curveCfg()})
  g.sink.clear()
  return g
}

const dataOf = g => g.graph.components.crv.data

// A step from the grid, which reaches everything
const step = (g, way) => g.sink[way]([''])

// What the FACE element commits for a drag, verbatim (see ui/kinds/curve/CurveFace.vue
// onChange/shapePath/shapeWas): the document, and an inverse that is the
// document as it was -- never the polyline either way
const faceEdit = (g, points) => {
  const was = dataOf(g).frames
  g.command('edit', {id: 'crv', patch: [['set', ['data', 'frames'],
    drawn(points)]], inverse: [['set', ['data', 'frames'],
    JSON.parse(json(was ?? null))]], desc: 'edit curve'})
}

// Every shape a reader could get at, which must be the same shape.  The DSP
// renders on `onEdit`; the face element and the panel render or read the
// document; nothing consults a stored polyline, because there is not one.
const readers = data => {
  const dsp = new Curve({voices: [{active: false}]})
  dsp.onEdit({data})

  return {dsp: dsp.points, view: docPoints(data), doc: data.frames}
}


console.log('one stored shape')
{
  const g = uiGraph()

  check('a new Curve stores its document', !!dataOf(g).frames?.length)
  check('...and no polyline beside it', dataOf(g).points === undefined,
    json(dataOf(g).points))

  const r = readers(dataOf(g))
  same('...which is what the DSP renders', r.dsp, RAMP)
  same('...and what a view draws', r.view, RAMP)
}


console.log('\nan edit on the face, and the undo of it')
{
  const g = uiGraph()
  faceEdit(g, DIP)

  same('the drag lands on the document', dataOf(g).frames, drawn(DIP))
  check('...and leaves no polyline in the config',
    dataOf(g).points === undefined, json(dataOf(g).points))

  const after = readers(dataOf(g))
  same('...so the DSP has the new shape', after.dsp, DIP)
  same('...and so does the view', after.view, DIP)

  // The bug, exactly: the undo moved one shape and the other stayed where the
  // edit had put it, so the face and the panel disagreed -- and went on
  // disagreeing after a reload, because both were saved
  step(g, 'undo')

  const back = readers(dataOf(g))
  same('an undo puts the document back', back.doc, drawn(RAMP))
  same('...so the DSP is back too', back.dsp, RAMP)
  same('...and the view with it', back.view, RAMP)
  check('the two agree, having nowhere to disagree',
    json(back.dsp) == json(back.view))

  step(g, 'redo')
  same('...and a redo returns the edit', readers(dataOf(g)).dsp, DIP)
}


console.log('\nan authored frame survives an edit that is not a drag')
{
  // A curve authored as an expression: the thing a stored polyline could not
  // describe, and which a rebuild from one would destroy
  const g = uiGraph()
  const expr = [{kind: 'equation', src: 'x*x'}]

  g.command('edit', {id: 'crv', patch: [['set', ['data', 'frames'], expr]],
    inverse: [['set', ['data', 'frames'], drawn(RAMP)]], desc: 'expression'})

  same('the expression is what is stored', dataOf(g).frames, expr)

  // ...and the DSP reads the SHAPE of it, without the expression ever being
  // stored as points anywhere.  `x*x` is rendered over -1..1 and folded onto
  // 0..1 (see frameDoc.framePoints), so it is a parabola sitting at 0.5 in the
  // middle and reaching 1 at both ends.
  const pts = readers(dataOf(g)).dsp
  const at  = t => sampleCurve(pts, t)
  check('...and the DSP reads the shape of it',
    Math.abs(at(0.5) - 0.5) < 0.01 && Math.abs(at(1) - 1) < 0.01 &&
    Math.abs(at(0) - 1) < 0.01 && Math.abs(at(0.75) - 0.625) < 0.01,
    `${at(0).toFixed(3)} ${at(0.5).toFixed(3)} ${at(0.75).toFixed(3)} ` +
    `${at(1).toFixed(3)}`)

  // An editor pref is not the shape, and must not touch it
  // ...as the editor writes one where none has been set yet (see
  // ui/editor/prefs.js)
  g.command('edit', {id: 'crv',
    patch: [['set', ['data', 'prefs'], {curve: {snap: false}}]],
    inverse: [['del', ['data', 'prefs']]], desc: 'snap'})
  same('...and a pref edit leaves it alone', dataOf(g).frames, expr)

  step(g, 'undo')
  same('...as does undoing one', dataOf(g).frames, expr)
}


console.log('\nwhat an older project becomes')
{
  // The shape every .skwerl on disk still holds: the polyline alone
  const old = upgradeConfig({type: 'Curve', data: {points: DIP, snap: true}})
  same('a stored polyline becomes a drawn frame', old.data.frames, drawn(DIP))
  check('...and stops being stored', old.data.points === undefined)
  check('...with the editor prefs kept', old.data.prefs?.curve?.snap === true)
  same('...and the shape unchanged', docPoints(old.data), DIP)

  // Opened in the panel once and never edited on the face: the two agree, so
  // the document is the authored one and is kept whole
  const expr = [{kind: 'equation', src: 'x*x'}]
  const agreed = upgradeConfig(
    {type: 'Curve', data: {frames: expr, points: docPoints({frames: expr})}})
  same('a document that still describes the polyline is kept',
    agreed.data.frames, expr)
  check('...and the polyline goes', agreed.data.points === undefined)

  // Dragged on the face after that, which is the broken pair: only a face or a
  // library write can leave the two apart, so the polyline is the newer of them
  const split = upgradeConfig({type: 'Curve', data: {frames: expr, points: DIP}})
  same('a polyline that disagrees wins, being the later edit',
    split.data.frames, drawn(DIP))
  same('...so the shape is the one that was sounding',
    docPoints(split.data), DIP)

  // Every upgrade is idempotent (see test/upgrade.js)
  same('...and running it again changes nothing',
    upgradeConfig(JSON.parse(json(split))).data, split.data)

  // A Map's shape is a Curve's, and moves with it
  const map = upgradeConfig({type: 'Map', data: {points: DIP}})
  same('a Map upgrades the same way', map.data.frames, drawn(DIP))

  // A CLIP stores its polyline and always did: it is the user's own input, not a
  // render of anything, so the document upgrade does not touch it.  What it
  // does go through is the lane-to-clips conversion and then the retirement of
  // Automation into Lanes, neither of which rewrites a shape -- and its points
  // go into bars, looping the whole of it (see upgrade.fixLaneClips, toLanes,
  // curveInBars)
  const lane = upgradeConfig(
    {type: 'Automation', data: {curves: [{points: DIP, bars: 2}]}})
  check('the lane is a Lanes lane now', lane.type == 'Lanes')
  // ...named, as every clip of a Lanes is (see engine/clips.withIds)
  same('a clip keeps its polyline',
    lane.data.lanes[0].clips,
    [{at: 0, len: 2, points: DIP.map(p => ({...p, t: 2 * p.t})),
      play: {from: 0, bars: 2}, id: 1}])
}


// A drag in the PANEL, where the document is edited through the frame editor,
// which is a visit of its own (see ui/docEditor.js).  The gesture is previewed
// into the document as it is made, so every other view of it follows -- which is
// what leaves a view building its inverse on release reading the shape it has
// just drawn (see ui/gestureSnap.js).  Undo then set the shape to what it
// already was: the step was taken, the redo button lit, and nothing moved.
console.log('\na drag, and the undo of it')
{
  const g = uiGraph()
  const bag = () => dataOf(g)

  // The host the views inside the panel write through, as FrameEditor is one
  const host = {
    // `editHost` and `docScope` are what a Vue component computes; this one owns
    // the scope and has nothing outside it, which is what those two say
    ...editHost.methods, ...docEditor.methods, editHost: null, docScope: true,
    $root: appRoot(g), editID: 'crv', editPort: undefined,
    docDesc: 'edit curves', _snap: null,
    get undoScope() {return docEditor.computed.undoScope.call(this)},
    // The two halves under test, verbatim from ui/FrameEditor.vue, less the
    // worker and the emit
    hostEdit(patch, inverse, desc) {
      editHost.methods.hostEdit.call(this, patch,
        gestureInverse(inverse, this._snap), desc)
      this._snap = null
    },
    hostPreview(patch) {
      this._snap ??= gestureSnap({data: bag()})
      Patch.apply({data: bag()}, patch)
    },
  }
  docEditor.mounted.call(host)

  // The drag: previews on the way, then the commit -- whose inverse the VIEW
  // reads out of the document on release, which is the whole trap
  const MID = [{t: 0, v: 0.4}, {t: 1, v: 0.6}]
  for (const points of [MID, DIP])
    host.hostPreview([['set', ['data', 'frames', 0], {kind: 'spline', points}]])

  same('the previews move the document, so every view follows',
    docPoints(bag()), DIP)
  check('...and are no step', !g.sink.entries.length)

  const at   = ['data', 'frames', 0]
  const dip  = {kind: 'spline', points: DIP}
  host.hostEdit([['set', at, dip]],
    [['set', at, JSON.parse(json(docOf(bag()).frames[0]))]], 'draw curve')

  const entries = g.sink.entries
  same('...and the commit lands', docPoints(bag()), DIP)
  check('...as one step, in the editor\'s visit',
    entries.length == 1 && entries[0].visit == host.visit.id,
    `${entries.length} entries`)

  // What the inverse has to be: where the gesture STARTED, not where it ended
  // -- kept as what differs between the two (see Patch.lean)
  same('the inverse reaches back past the whole gesture',
    entries[0].undo.map(([, d]) => d.patch),
    [Patch.diff(at, dip, drawn(RAMP)[0])])

  host.hostUndo()
  same('...so undoing the drag undoes it', docPoints(bag()), RAMP)
  check('...and it is there to redo', g.sink.canRedo(host.undoScope))

  host.hostRedo()
  same('...which puts it back', docPoints(bag()), DIP)

  // A commit with no gesture behind it -- a menu action, a converted frame --
  // has read nothing too early, so its own inverse stands
  host.hostEdit([['set', at, {kind: 'equation', src: 'x*x'}]],
    [['set', at, JSON.parse(json(docOf(bag()).frames[0]))]], 'expression')
  host.hostUndo()
  same('an edit that was never dragged undoes on its own inverse',
    docPoints(bag()), DIP)

  docEditor.beforeUnmount.call(host)
}


console.log('\nEsc puts back what the previews moved')
{
  // A host that applies its previews to the document in place, as the frame
  // editor does: a drag moves the frame and adds a key, then is abandoned
  const bag  = {frames: [{kind: 'spline', points: [{t: 0, v: 0}]}], _levels: 'big'}
  const snap = gestureSnap({data: bag})

  bag.frames = [{kind: 'spline', points: [{t: 0, v: 1}]}]
  bag.added  = true
  Patch.apply({data: bag}, restoreOps(snap.data, bag, ['data']))

  check('the frame is what it was before the drag', bag.frames[0].points[0].v == 0)
  check('...a key the drag added is gone', !('added' in bag))
  check('...and a cache is left alone', bag._levels == 'big')
}

done('curvedoc')
