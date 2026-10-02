// Lanes: the component that replaces Automation (see docs/Lanes.md).
//
// Three things are checked here and they are the three that P1 is about.
//
//  - A lane is identified by its SLOT and drawn at its ROW, and those are two
//    different numbers.  Reordering permutes one array and renames nothing;
//    deleting is the only operation that takes a port away.
//  - The free list is DERIVED -- a new lane takes the lowest slot not in use --
//    so a hole is filled rather than growing the slot numbers for ever, and
//    there is no second copy of it to disagree with the lanes themselves.
//  - The curve DSP is the one Automation had, unchanged: same gaps, same
//    repeats, same answer at a seek.  If this drifts from test/automation.js
//    the component has stopped agreeing with the clip spine.
//
//   node test/lanescomp.js       (regenerate test/.work first: test/build.sh)
import {join} from 'path'
import {installGlobals, makeCtx, Engine, WORK, sampleWindow, lanesInputs}
  from './lib/harness.js'
import {check, done} from './lib/check.js'

await installGlobals()

const {default: Lanes} = await import(join(WORK, 'audio/Lanes.js'))
const {buildConfig, stripKeys, stripEdit, stripWire} =
  await import(join(WORK, 'engine/strips.js'))
const {configFor} = await import(join(WORK, 'engine/faces.js'))
const {valueAt, endValues, sortClips, chopTo, regionOf, regionTo, offOf,
  barsOf, clampClip, fitClip, MIN_LEN, idClips, withIds, insert, phaseOf} =
  await import(join(WORK, 'engine/clips.js'))
const {kindOf, KINDS, CURVE, kindForMedia, clipFrom} =
  await import(join(WORK, 'engine/kinds/index.js'))
const {activeAt}          = await import(join(WORK, 'algo/noteSched.js'))
const {bagKey}            = await import(join(WORK, 'engine/MediaResolve.js'))
const {upgradeConfig}     = await import(join(WORK, 'engine/upgrade.js'))
const {GATE, FREQ, freqToNote} = await import(join(WORK, 'engine/note.js'))
const {default: Random}   = await import(join(WORK, 'algo/Random.js'))
// The UI half, from the mirror like everything else: it reaches the media stack
// for a sample's picture, and that reaches the DSP through the EQ curve -- which
// outside the mirror has no `_BLOCK_` substituted (see test/build.sh)
const {uiOf, uiForMedia, BLANK, CURVE: CURVE_PAINT} =
  await import(join(WORK, 'ui/kinds/index.js'))
const {notePattern}       = await import(join(WORK, 'engine/mediaDrop.js'))
const {default: Patch}    = await import(join(WORK, 'engine/Patch.js'))

const json = v => JSON.stringify(v)
// The ports a Lanes plays that feed one output kind: `auto`, `note`, `audio`
const portsOf = (comp, out) => comp.ports.filter(p => p.name.startsWith(out))
const same = (name, got, want) => check(name, json(got) == json(want), json(got))

const RAMP = [{t: 0, v: 0}, {t: 1, v: 1}]

// A lane bag, and the data around one
const lane = clips => ({name: '', clips})
const data = (lanes, order) =>
  ({lanes, order: order ?? lanes.map((_, i) => i).filter(i => lanes[i]),
    snap: true, laneH: 60})


console.log('a lane is its slot, and is drawn at its row')
{
  const d = data([lane([]), lane([]), lane([])])

  same('the keys are the slots, in row order',
    stripKeys(Lanes, {data: d}), [0, 1, 2])

  const cfg = buildConfig('Lanes', d)
  check('every lane has three outputs',
    !!(cfg.outputs.audio0 && cfg.outputs.note0 && cfg.outputs.auto0))
  check('...typed for what they carry',
    cfg.outputs.audio0.type == 'audio' && cfg.outputs.note0.type == 'note' &&
    cfg.outputs.auto0.type == 'signal')
  check('...and no more than the lanes there are',
    cfg.outputs.auto3 === undefined)

  // The whole point of the slot: a reorder renames NOTHING
  const moved = buildConfig('Lanes', {...d, order: [2, 0, 1]})
  same('a reorder leaves the port set exactly as it was',
    Object.keys(cfg.outputs).sort(), Object.keys(moved.outputs).sort())
  same('...and only changes which row each is drawn at',
    stripKeys(Lanes, {data: {...d, order: [2, 0, 1]}}), [2, 0, 1])
}


console.log('\nadding, deleting and the free list')
{
  const cfg = {...Lanes.config, data: data([lane([]), lane([])])}

  // Two at a time, so the count stays even and a row of the face holds two
  const add = Lanes.stripData(cfg, 2, 0, 2)
  const got = apply(cfg.data, add.patch)
  same('a pair added takes the next two slots', got.order, [0, 1, 2, 3])
  check('...and they are real lanes', !!got.lanes[2] && !!got.lanes[3])

  // A delete out of the MIDDLE is the case the slot exists for
  const cut = Lanes.stripData({...cfg, data: got}, 1, 1, 0)
  const hole = apply(got, cut.patch)
  same('deleting a middle lane takes it out of the order', hole.order, [0, 2, 3])
  check('...and leaves a hole where it was, costing nothing',
    hole.lanes[1] === null)
  check('...while every other lane keeps its slot',
    hole.lanes[0] && hole.lanes[2] && hole.lanes[3])

  const ports = buildConfig('Lanes', hole)
  check('the deleted lane`s ports go', ports.outputs.auto1 === undefined)
  check('...and no other port is renamed',
    !!(ports.outputs.auto0 && ports.outputs.auto2 && ports.outputs.auto3))

  // The free list, derived: the lowest slot not in use, which is the hole
  const back = apply(hole, Lanes.stripData({...cfg, data: hole}, 3, 0, 1).patch)
  check('the next lane added fills the hole', !!back.lanes[1])
  same('...and is drawn where it was asked for', back.order, [0, 2, 3, 1])

  // Trailing holes are not kept -- an hour's editing would leave a tail of them.
  // A hole in the MIDDLE is kept, because the slots above it are still in use:
  // `lanes` is indexed by slot, so trimming one would move every lane above it.
  const four = data([lane([]), lane([]), lane([]), lane([])])
  const top  = apply(four, Lanes.stripData({...cfg, data: four}, 3, 1, 0).patch)
  check('a hole at the END is trimmed rather than stored',
    top.lanes.length == 3, `${top.lanes.length}`)

  const mid = apply(four, Lanes.stripData({...cfg, data: four}, 1, 1, 0).patch)
  check('...while one in the middle stays, holding the slots above it',
    mid.lanes.length == 4 && mid.lanes[1] === null, `${mid.lanes.length}`)

  check('the last lane cannot be deleted',
    Lanes.stripData({...cfg, data: data([lane([])])}, 0, 1, 0) === null)
}


// What goes into the history for a lane added or deleted.  The patch says which
// SLOTS changed and nothing about the lanes around them; the inverse is the
// lists as they were, whole, which the history keeps as what differs (see
// Patch.lean) -- so a lane added to a full arrangement costs the history a few
// bytes and not every other lane's clips twice (Joseph, 2026-09-24).
console.log('\nwhat a lane added or deleted puts in the history')
{
  const clips = n => Array.from({length: n}, (_, i) =>
    ({at: i, len: 1, bars: 1, points: RAMP}))
  // Named as a loaded project's are (see upgrade.js)
  const full = idClips(data([lane(clips(40)), lane(clips(40)), lane(clips(40))]))
  const cfg  = {...Lanes.config, data: full}
  // A deleted lane's own clips are what undoing it needs, and all it needs
  const one = json(full.lanes[0]).length
  const roundTrip = (name, {patch, inverse}, own = 0) => {
    const root = {data: JSON.parse(json(full))}
    Patch.apply(root, JSON.parse(json(patch)))
    Patch.apply(root, JSON.parse(json(inverse)))
    check(name, json(root.data) == json(full))

    const kept = Patch.lean(patch, inverse)
    check('...and the history keeps no other lane\'s content',
      json(kept).length < own + 400,
      `${json(kept).length} bytes of ${json(full).length}`)
  }
  const lanesOps = patch => patch.filter(op => op[1][1] == 'lanes')

  const add = Lanes.stripData(cfg, 3, 0, 1)
  same('adding a lane appends its one slot',
    lanesOps(add.patch).map(([op, path]) => [op, path]),
    [['ins', ['data', 'lanes', 3]]])
  roundTrip('...and its inverse puts the data back exactly', add)

  // A copy lands holding what it copies, in the one edit (LanesEditor.duplicateLane)
  const dup = Lanes.stripData(cfg, 1, 0, 1, [full.lanes[0]])
  const dupped = {data: JSON.parse(json(full))}
  Patch.apply(dupped, JSON.parse(json(dup.patch)))
  // ...its clips under ids of their own: the same ids twice in one Lanes would
  // be two clips any selection or gesture could mistake for each other (see
  // engine/clips.withIds)
  const copy  = dupped.data.lanes[dupped.data.order[1]]
  const noIds = l => json({...l, clips: l.clips?.map(c => ({...c, id: undefined}))})
  check('a filled lane is added holding what it was given',
    noIds(copy) == noIds(full.lanes[0]))
  const ids = dupped.data.lanes.flatMap(l => l?.clips ?? []).map(c => c.id)
  check('...under ids nothing else has', ids.every(id => 0 < id) &&
    new Set(ids).size == ids.length, json(ids))

  const mid = Lanes.stripData(cfg, 1, 1, 0)
  same('deleting a middle lane writes its slot, and not the list',
    lanesOps(mid.patch).map(([op, path]) => [op, path]),
    [['set', ['data', 'lanes', 1]]])
  roundTrip('...and its inverse puts the data back exactly', mid, one)

  const end = Lanes.stripData(cfg, 2, 1, 0)
  check('deleting the last slot takes it off the end',
    lanesOps(end.patch).every(([op, path]) => op == 'del' && path[2] == 2),
    json(lanesOps(end.patch)))
  roundTrip('...and its inverse puts the data back exactly', end, one)
}


console.log('\nnotes are drawn inside the lines')
{
  // A clip's frame is its rect's outermost pixels, so a note laid out to the
  // rect's own edges sat ON it -- the lowest, the first and the last -- and a
  // run of notes merged into one bar.  And one pitch sat on the bottom, which
  // the painter's own comment said should be the middle (Joseph, 2026-09-23).
  const {paintNotes} = await import(join(WORK, 'ui/kinds/note/NoteUI.js'))
  const {Lane}       = await import(join(WORK, 'ui/kinds/Lane.js'))
  const rect = {x: 10, y: 20, w: 100, h: 40}
  const bars = notes => {
    const out = []
    const ctx = {fillRect: (x, y, w, h) => out.push({x, y, w, h}),
      getTransform: () => ({a: 1}), set fillStyle(v) {}, set globalAlpha(v) {}}
    paintNotes(ctx, new Lane({rect, view: {t0: 0, t1: 1, v0: 0, v1: 1},
      axis: {start: 0, end: 1}, notes, from: 0, beats: 4}), rect, 192)
    return out
  }

  const arp = bars([60, 64, 67, 72].map((note, t) => ({t, dur: 1, note})))
  const inside = b => rect.x < b.x && b.x + b.w < rect.x + rect.w &&
    rect.y < b.y && b.y + b.h < rect.y + rect.h

  check('every note is inside the frame', arp.length == 4 &&
    arp.every(inside), json(arp))
  check('...and two in a row are two', arp.every((b, i) =>
    !i || arp[i - 1].x + arp[i - 1].w < b.x), json(arp.map(b => [b.x, b.w])))

  const one = bars([0, 1, 2, 3].map(t => ({t, dur: 1, note: 60})))
  const mid = one[0].y + one[0].h / 2

  check('a pattern on one pitch sits in the middle',
    Math.abs(mid - (rect.y + rect.h / 2)) < 1, mid)
}


console.log('\nfit to length: one time round of the play loop, from the top')
{
  // Every kind by one rule: `len` becomes the loop's length, and the phase goes
  // back to the loop's start -- which is `off` for a clip with a window of its
  // own, and zero for one whose loop is its whole content (Joseph, 2026-09-23)
  const pts = [{t: 0, v: 0}, {t: 1, v: 1}]
  const cases = [
    ['a trimmed curve',   {at: 2, len: 3, bars: 1, off: 0.3, points: pts},
      {len: 1, off: undefined}],
    ['a windowed curve',  {at: 2, len: 3, bars: 2, off: 0.5, span: 0.5, points: pts},
      {len: 0.5, off: 0.5}],
    ['a note pattern',    {kind: 'note', at: 0, len: 4, off: 0.25, notes: [],
      play: {from: 2, bars: 1}}, {len: 1, off: undefined}],
    ['a sequence',        {kind: 'seq', at: 0, len: 4, off: 0.25, notes: [],
      play: {from: 2, bars: 1}}, {len: 1, off: undefined}],
    ['a sample',          {kind: 'sample', at: 1, len: 2, off: 0.1, src: 'x:y',
      play: {from: 0.2, bars: 0.25}}, {len: 0.25, off: undefined}],
  ]

  for (const [what, clip, want] of cases) {
    const got = fitClip(clip)

    check(`${what} fits its loop`, Math.abs(got.len - want.len) < 1e-9 &&
      got.off === want.off && got.at === clip.at,
      json({len: got.len, off: got.off, at: got.at}))
  }

  // ...and a clip that already fits is left exactly as it was
  const done = {at: 0, len: 1, bars: 1, points: pts}
  check('a clip that fits is unchanged', json(fitClip(done)) == json(done),
    json(fitClip(done)))
}


console.log('\ndeleting a lane takes ITS ports and wires, and nothing else')
{
  // A lane is named by the slot it keeps for life, so deleting one out of the
  // middle moves nothing.  Both halves of the delete were walked by POSITION:
  // the ports removed were the top lane's, and every wire above the hole was
  // slid onto its neighbour's port -- one of which no longer existed (Joseph,
  // 2026-09-23).
  const d    = data([lane([]), lane([]), lane([]), lane([])])
  const comp = {...buildConfig('Lanes', d), type: 'Lanes', data: d}
  const edit = stripEdit(comp, 1, 1, 0)
  // A port deleted, as against a lane slot trimmed off the end of the data
  const dels = patch => patch.filter(o => o[0] == 'del' && o[1][0] != 'data')
  const gone = dels(edit.patch).map(o => o[1][1]).sort()

  same('the deleted lane\'s three ports go', gone,
    ['audio1', 'auto1', 'note1'])
  check('...and no other lane loses one',
    !dels(edit.patch).some(o => /[023]$/.test(o[1][1])))

  const wire = stripWire(Lanes, comp, 1)

  check('its wires go with it', wire('auto1') === null && wire('audio1') === null)
  same('...and every other lane\'s stay exactly where they were',
    ['auto0', 'auto2', 'note3', 'audio3'].map(wire),
    ['auto0', 'auto2', 'note3', 'audio3'])

  // ...and deleting by ROW when the order is not the slots: row 0 here is the
  // lane in slot 3
  const r    = {...d, order: [3, 0, 1, 2]}
  const rc   = {...buildConfig('Lanes', r), type: 'Lanes', data: r}
  const redit = stripEdit(rc, 0, 1, 0)

  same('a row is deleted by the slot it shows, not by its number',
    dels(redit.patch).map(o => o[1][1]).sort(),
    ['audio3', 'auto3', 'note3'])
  check('...and its wires are that slot\'s', stripWire(Lanes, rc, 0)('auto3')
    === null && stripWire(Lanes, rc, 0)('auto0') == 'auto0')
}


console.log('\neach row of the face shows its OWN lane')
{
  // A row is where a lane is DRAWN and a slot is which lane it IS, and
  // `data.lanes` is by slot.  The face's elements were handed the row alone, so
  // after a reorder a row read another lane's clips and name -- and a label
  // with no index asked what strip 0 was wired to, which is why every unnamed
  // lane on the face was called after the first one's destination (Joseph,
  // 2026-09-23).
  const d   = {lanes: [{name: 'zero', clips: []}, {name: 'one', clips: []},
    {name: '', clips: []}], order: [2, 0, 1], snap: true}
  const cfg = configFor('Lanes', d)
  const of  = kind => (cfg.ui ?? []).filter(e => e.ui == kind)
    .sort((a, b) => a.grow - b.grow)

  same('row by row, the labels read the lanes the order names',
    of('text').map(e => e.data[1]), [2, 0, 1])
  same('...and ask about those lanes\' wiring, not strip 0\'s',
    of('text').map(e => e.index), [2, 0, 1])
  same('...and the previews show those lanes\' clips',
    of('lanes').map(e => e.data[1]), [2, 0, 1])
  same('...with the ports they sit beside', of('port')
    .filter(e => e.output?.startsWith('auto')).sort((a, b) => a.grow - b.grow)
    .map(e => e.output), ['auto2', 'auto0', 'auto1'])
  same('an unnamed lane is numbered by where it is drawn',
    of('text').map(e => e.placeholder), ['1', '2', '3'])
}


console.log('\nthe face never draws a row the ports do not have')
{
  // `order` is row -> slot and `lanes` is what each slot holds: two halves of
  // one fact.  Apart, the COUNT (`order.length`) and the KEYS (the slots that
  // really exist) disagree, and the face drew a port element for a port
  // `buildConfig` never made -- `audio8` on a component with eight lanes
  // (Joseph, 2026-09-21).
  const bad = {lanes: [lane([]), lane([])], order: [0, 1, 7], snap: true}

  same('a slot the lanes do not hold is not a key',
    stripKeys(Lanes, {data: bad}), [0, 1])

  const cfg = configFor('Lanes', bad)
  const els = (cfg.ui ?? []).filter(e => e.ui == 'port')

  check('...and the face draws no element for it',
    els.every(e => e.input ? cfg.inputs[e.input] : cfg.outputs[e.output]),
    els.map(e => e.output ?? e.input).join(' '))

  // ...and the file is put back in step on the way in, so a project does not
  // go on carrying the disagreement
  const fixed = {type: 'Lanes', data: {...bad, order: [0, 1, 7]}}
  upgradeConfig(fixed)
  same('a loaded file has them back in step', fixed.data.order, [0, 1])

  // A lane nothing names keeps its slot rather than being dropped: it owns
  // ports, and losing it would take wires with it
  const orphan = {type: 'Lanes',
    data: {lanes: [lane([]), lane([]), lane([])], order: [2, 0]}}
  upgradeConfig(orphan)
  same('...and a lane nothing names is drawn at the end',
    orphan.data.order, [2, 0, 1])
}


console.log('\ntwo registries, joined by the kind`s name')
{
  // What a clip HOLDS is the engine's and what it LOOKS like is the UI's, and
  // the two are separate files so a canvas painter never reaches the worker
  // (see engine/kinds/, ui/kinds/).  The NAME is the join, and
  // these are the checks that it holds.
  const engine = Object.keys(KINDS)

  check('every engine kind has a painter',
    engine.every(k => uiOf(k) !== BLANK), engine.join(' '))
  check('...and all four are there',
    engine.length == 4, engine.join(' '))
  check('...answering to the same name',
    engine.every(k => uiOf(k).kind == KINDS[k].kind))
  check('...and naming an editor to open',
    engine.every(k => !!uiOf(k).editor))

  // No kind at all is a curve on BOTH sides, which is what every clip written
  // before kinds existed is
  check('no kind draws as a curve', uiOf(undefined) === CURVE_PAINT)
  check('...as it plays as one', kindOf({}) === CURVE)

  // ...and a stranger draws nothing rather than guessing, exactly as it plays
  // nothing rather than guessing
  check('an unheard-of kind draws blank', uiOf('trombone') === BLANK)
  check('...with no editor behind it', BLANK.editor === null)
  check('...and the block is still drawn around it',
    typeof BLANK.body == 'function' && typeof BLANK.overlay == 'function')
}


console.log('\na library file becomes the clip it IS')
{
  // The switch this replaced lived in the editor, knew about two kinds, and
  // silently made a curve of everything else -- so a MIDI file loaded into a
  // clip did nothing at all.  Which kind a file becomes, and HOW that file is
  // read, is the kinds' own business now (Joseph, 2026-09-20).
  //
  // Reading is the UI half's: it is I/O, and the engine half is imported by the
  // worker to play a lane (see ui/kinds/).  What is checked here is the
  // mapping and the layering; the reads themselves need a library.
  check('a curve file maps to the curve painter',
    uiForMedia('curve') === CURVE_PAINT)
  check('a midi file maps to the note painter',
    uiForMedia('midi')?.kind == 'note')
  check('a seq file maps to the sequence painter',
    uiForMedia('seq')?.kind == 'seq')
  check('a sample file maps to the sample painter',
    uiForMedia('sample')?.kind == 'sample')
  check('...and a kind no clip reads maps to nothing',
    uiForMedia('project') === null)

  check('every kind can be read', Object.values(KINDS)
    .every(k => typeof uiOf(k.kind).read == 'function'))

  // The layering that put `MThd` through JSON.parse: the worker's half must not
  // reach the media stack at all -- nor answer for a canvas, which is what sent
  // a sample clip's peaks to the one copy of the config that has no canvas
  check('the engine half does no reading',
    Object.values(KINDS).every(k => k.read === undefined))
  check('...and does not say how a clip is drawn',
    Object.values(KINDS).every(k => k.view === undefined))

  // ...and each says how long its own payload is, in bars
  check('a note pattern is as long as its loop',
    KINDS.note.barsOf({notes: [], play: {from: 4, bars: 2}}) == 2)

  // ...and a MIDI file's clip is as long as its notes, and no longer.  Its
  // payload carried the pattern's `len` -- beats -- and spread onto the clip it
  // became the clip's length in bars: eight bars, four repeats of a two-bar
  // arpeggio (Joseph, 2026-09-23)
  const arp   = notePattern([0, 1, 2, 3, 4, 5, 6, 7].map(t =>
    ({t, dur: 0.9, note: 60 + t, vel: 1})), 4)
  const nbars = await uiOf('note').barsOf(null, arp, {beats: 4})
  const nclip = clipFrom('note', arp, nbars)

  check('a two-bar MIDI pattern makes a two-bar clip', nbars == 2 &&
    nclip.len == 2, json({bars: nbars, len: nclip.len}))
  check('a curve carries its own length',
    KINDS.curve.barsOf({bars: 3}) == 3)
}


console.log('\nwhat is dragged is what lands')
{
  // A ghost and a placed clip are drawn from the SAME fields, because both
  // come from the kind's own `view`.  They did not: the ghost carried `points`
  // whatever it held, so a sample previewed as an empty curve -- and `onDrop`
  // then wrote `points` too, so it LANDED as a flat curve with the sample's
  // name on it (Joseph, 2026-09-20).
  const held = {
    curve:  {points: RAMP},
    note:   {notes: [{t: 0, dur: 1, note: 60}]},
    seq:    {notes: [{t: 0, dur: 1, vel: 1}], play: {from: 0, bars: 1}},
    // Named so the "Cannot show" line this prints, from the lookup below
    // reaching for a library that is not here, reads as what it is
    sample: {src: 'lib:sample/no-such-file'},
  }

  // Exactly what each publishes.  A sample's is looked up from its `src` and is
  // null with no library behind it, so the FIELD is what is checked here and
  // the value is what the browser shows -- its envelope, and its audio for a
  // lane zoomed in past that.
  const FIELDS = {curve: ['points'], note: ['notes', 'from', 'beats'],
    seq: ['notes', 'from', 'beats'], sample: ['peaks', 'audio']}

  for (const [kind, payload] of Object.entries(held)) {
    const clip = {kind, at: 0, len: 2, bars: 2, ...payload}
    const view = uiOf(kind).view(clip, {beats: 4})

    same(`a ${kind} clip publishes its own fields and no others`,
      Object.keys(view), FIELDS[kind])

    // ...and the SAME ones whether it is on a lane or on the pointer: one
    // function, so there is nothing to disagree
    same(`...the same fields on the pointer as on the lane`,
      Object.keys(uiOf(kind).view({kind, ...payload}, {beats: 4})),
      Object.keys(view))
  }

  // The fields are the kind's OWN -- a sample publishes no points, so nothing
  // can draw it as a flat curve by accident
  check('a sample publishes no points',
    uiOf('sample').view({}).points === undefined)
  check('a note publishes no points',
    uiOf('note').view({notes: []}).points === undefined)

  // A note's `t` is in beats and the axis is 0..1 of the LOOP, so what the
  // painter is handed is the loop's length in beats -- bars times the song's
  // beats to a bar.  It was `clip.len`, which is bars: the pointer drew a
  // freshly read pattern right and the placed clip four times too wide.
  check('a note clip is drawn over its own beats',
    uiOf('note').view({notes: [], play: {from: 0, bars: 4}, len: 1},
      {beats: 4}).beats == 16)

  // ...from where the loop starts, and the notes as they are stored: what a
  // painter reads is what an edit writes back
  const late = uiOf('note').view({notes: [{t: 6, dur: 1, note: 60}],
    play: {from: 4, bars: 1}}, {beats: 4})
  check('...its notes from where its loop does',
    late.from == 4 && late.notes[0].t == 6, json(late))
}


console.log('\nevery kind opens its own editor, on its own payload')
{
  // The dispatch the panel makes (see ui/panels/Lanes.vue).  Two answers per
  // clip and they are different things: WHICH editor, and WHAT it is opened on.
  const PAYLOAD = {seq: 'notes', note: 'notes'}

  const bagFor = (clip, lane, at) => {
    const key = PAYLOAD[clip?.kind]
    if (key == undefined) return null

    const base = ['data', 'lanes', lane, 'clips', at]
    return key == 'notes' ? base : [...base, key]
  }

  const curve = {at: 0, len: 4, bars: 4, points: RAMP}
  const note  = {kind: 'note', at: 0, len: 4, play: {from: 0, bars: 4},
    notes: []}
  const seq   = {kind: 'seq', at: 0, len: 4, play: {from: 0, bars: 1},
    notes: [{t: 0, dur: 1, vel: 1}]}

  const wav = {kind: 'sample', at: 0, len: 4, bars: 4, src: 'x:y'}

  // NOTHING open resolves to nothing.  `uiOf(undefined)` answers CURVE --
  // a clip with no `kind` IS a curve -- so "what would this kind open" is
  // truthy even with no clip at all, and a panel guarding on that crashed the
  // moment a Lanes was selected (Joseph, 2026-09-20).
  const editorFor = clip => clip ? uiOf(clip.kind).editor : null

  check('no clip opens no editor', editorFor(null) === null)
  check('...even though a missing kind is a curve',
    uiOf(undefined).editor == 'CurveEditor')

  check('a curve opens the curve editor',
    uiOf(curve.kind).editor == 'CurveEditor')
  check('a sample opens the sample editor',
    uiOf(wav.kind).editor == 'SampleClipEditor')

  // The MENU is the kind's too: a sample cannot be chopped, and the clip is
  // named for what it holds rather than always "curve"
  // `canChop`, not the presence of a method: with inheritance every kind HAS a
  // `chop` -- the base's, which hands back nothing (see ClipKind)
  check('a sample cannot be chopped', !KINDS.sample.canChop)
  check('...and the three that can, can',
    KINDS.curve.canChop && KINDS.note.canChop && KINDS.seq.canChop)
  check('a chop of one that cannot leaves it alone',
    chopTo(wav) === wav)
  same('every kind says what it is called',
    Object.values(KINDS).map(k => k.label),
    ['Curve', 'Notes', 'Sequence', 'Sample'])
  check('...on the clip itself, which is what it edits',
    bagFor(wav, 0, 0) === null)
  check('a note opens the roll', uiOf(note.kind).editor == 'NoteEditor')
  check('a sequence opens the sequence editor',
    uiOf(seq.kind).editor == 'SeqEditor')

  // The curve editor edits the WHOLE clip -- its region and its length as well
  // as its shape -- so it takes an index and no bag
  check('the curve editor is opened on the clip itself',
    bagFor(curve, 0, 0) === null)

  // ...and so are the other two: a note clip and a seq clip each IS a pattern
  same('a note editor is opened on the clip',
    bagFor(note, 2, 1), ['data', 'lanes', 2, 'clips', 1])
  same('...and a sequence editor too',
    bagFor(seq, 2, 1), ['data', 'lanes', 2, 'clips', 1])
  same('...which is what the kind says it keeps its content under',
    [uiOf('note').payload, uiOf('seq').payload], [[], []])

  // Walking that path has to reach the thing the editor expects
  const comp = {data: {lanes: [null, null, {name: '', clips: [null, seq]}]}}
  let at = comp
  for (const k of bagFor(seq, 2, 1)) at = at?.[k]
  check('...which is where the pattern really is', at?.notes === seq.notes)
}


console.log('\nthe resize grip may shrink only into empty, unwired lanes')
{
  const cfg = n => ({...Lanes.config,
    data: data(Array.from({length: n}, () => lane([])))})

  check('an empty tail comes off', Lanes.canShrink(cfg(4), 2, new Set()))

  const held = new Set(['auto3'])
  check('...but not one with a wire on it',
    !Lanes.canShrink(cfg(4), 2, held))
  check('...and a wire below the cut does not stop it',
    Lanes.canShrink(cfg(4), 4, held))

  const full = {...Lanes.config, data: data([lane([]), lane([]), lane([]),
    lane([{at: 0, len: 2, bars: 2, points: RAMP}])])}
  check('a lane with clips on it is not dragged away',
    !Lanes.canShrink(full, 2, new Set()))
  check('growing is never refused', Lanes.canShrink(full, 8, new Set()))
}


console.log('\nthe face draws a row per lane, wired to that lane`s slot')
{
  const d   = data([lane([]), lane([]), lane([])], [2, 0, 1])
  const ui  = configFor('Lanes', d).ui
  const out = ui.filter(e => e.output?.startsWith('auto'))

  same('the ports are drawn in ROW order',
    out.map(e => e.output), ['auto2', 'auto0', 'auto1'])
  check('...each tagged with the row it is on',
    out.every((e, i) => e.grow === i))
}


console.log('\na sample clip plays the audio it was handed')
{
  // Through the REAL engine and a real audio port.  The first version of this
  // built its own `[voice][sample]` buffer by hand -- an audio port is
  // `[voice][channel][sample]` -- so it passed against a shape that does not
  // exist while the DSP was destroying the port (Joseph, 2026-09-20).  A test
  // that invents the thing it is checking is worse than no test.
  const N    = 4800
  const tone = new Float32Array(N).fill(0.5)

  const graph = (extra = {}) => ({
    components: {
      l: {type: 'Lanes', x: 0, y: 0, data: {order: [0], lanes: [{name: 'a',
        clips: [{kind: 'sample', at: 0, len: 4, bars: 4, src: 'x:y',
          gain: 1, rate: 1, _window: sampleWindow([tone]), ...extra}]}]}},
      o: {type: 'AudioOut', x: 8, y: 0}},
    connections: [{srcID: 'l', srcPort: 'audio0', dstID: 'o', dstPort: 'audio'}],
  })

  const play = async extra => {
    const e = new Engine()
    await e.load(graph(extra))
    await e.run(4)

    const buf = e.graph.components.get('l').outputs.audio0
    let peak  = 0

    for (let v = 0; v < buf.length; v++)
      for (let ch = 0; ch < buf[v].length; ch++)
        for (let i = 0; i < buf[v][ch].length; i++)
          peak = Math.max(peak, Math.abs(buf[v][ch][i]))

    return {peak, buf}
  }

  const {peak, buf} = await play()

  check('the port is still a port afterwards',
    Array.isArray(buf[0]) && buf[0][0] instanceof Float32Array,
    Array.isArray(buf[0]) ? typeof buf[0][0] : 'not an array')
  check('...with a channel per channel, not a sample per channel',
    buf[0].length == 2, `${buf[0].length}`)
  check('the lane puts the file out', 0.4 < peak && peak < 0.6, `${peak}`)

  // A clip-wide gain, rate or loop switch is NOT read.  How loud a sample is
  // and how fast it plays are the document's -- one region at a time -- and a
  // second pair of knobs over the whole clip was a second account of `gain` and
  // `stretch` (Joseph, 2026-09-22).  A project written before they went still
  // carries them, so what matters is that they are ignored rather than obeyed.
  const quarter = await play({gain: 0.25, rate: 2})
  check('a clip-wide gain and rate are not read',
    Math.abs(quarter.peak - peak) < 1e-6,
    `${peak.toFixed(4)} -> ${quarter.peak.toFixed(4)}`)

  // ...and a clip that is a DOCUMENT: what comes out is what its regions say,
  // READ rather than rendered into the buffer (see engine/SampleSource.js).
  // The file is one tenth of a second at 48k, and four blocks is ten
  // milliseconds of it, so these all land inside the first region.
  const SEC = N / 48000

  const flip = await play({regions: [{at: 0, from: 0, to: SEC,
    fx: {invert: true}}], play: {from: 0, to: SEC}})

  check('a region flips the phase where it says to',
    flip.buf[0][0][10] < 0 && Math.abs(flip.peak - peak) < 1e-6,
    `${flip.buf[0][0][10].toFixed(4)}`)

  const soft = await play({regions: [{at: 0, from: 0, to: SEC,
    fx: {gain: -6}}], play: {from: 0, to: SEC}})

  check('...and a gain is applied as it is read',
    Math.abs(soft.peak - peak * 0.5012) < 1e-3,
    `${peak.toFixed(4)} -> ${soft.peak.toFixed(4)}`)

  // A region that starts later leaves silence in front of it, which is what a
  // lane plays there: no region, no sample
  const late = await play({regions: [{at: SEC / 2, from: 0, to: SEC / 2}],
    play: {from: 0, to: SEC}})

  check('...and where no region covers, the lane plays silence',
    !late.buf[0][0][10], `${late.buf[0][0][10]}`)

  // A clip that names a file nothing has decoded yet is silent rather than
  // broken: the fetch lands as an edit, and until it does there is nothing
  const quiet = new Lanes({nVoices: 1})
  quiet.onEdit({data: {order: [0], lanes: [lane([
    {kind: 'sample', at: 0, len: 4, bars: 4, src: 'x:y'}])]}})
  check('a clip whose audio has not arrived is not run',
    portsOf(quiet, 'audio').length == 0)


  // ...and no lane hears another one.  `sampleAll` writes as many channels as
  // the WINDOW holds and no more, and the scratch buffer it writes into is one
  // array for every lane -- so a mono clip left the right channel holding
  // whatever the last stereo clip had put there.  One lane's audio came out of
  // another's (Joseph, 2026-09-21), and with nothing else playing the same clip
  // was simply silent on the right.
  const both = new Float32Array(N).fill(0.5)
  const solo = new Float32Array(N).fill(0.25)

  const two = new Engine()
  await two.load({
    components: {
      l: {type: 'Lanes', x: 0, y: 0, data: {order: [0, 1], lanes: [
        lane([{kind: 'sample', at: 0, len: 4, bars: 1, src: 'x:y', gain: 1,
          rate: 1}]),
        lane([{kind: 'sample', at: 0, len: 4, bars: 1, src: 'x:z', gain: 1,
          rate: 1}])]}},
      o: {type: 'AudioOut', x: 8, y: 0}},
    connections: [{srcID: 'l', srcPort: 'audio0', dstID: 'o', dstPort: 'audio'}],
  })

  two.graph.onEdit({id: 'l', patch: [
    ['set', ['data', 'lanes', 0, 'clips', 0, '_window'], sampleWindow([both, both])],
    ['set', ['data', 'lanes', 1, 'clips', 0, '_window'], sampleWindow([solo])]]})

  await two.run(4)

  const outs = two.graph.components.get('l').outputs
  const at   = (port, ch) => outs[port][0][ch][0]

  check('a stereo clip comes out of both channels',
    at('audio0', 0) == 0.5 && at('audio0', 1) == 0.5)
  check('a MONO clip is centred, not left-only',
    at('audio1', 0) == 0.25 && at('audio1', 1) == 0.25,
    `${at('audio1', 0)} ${at('audio1', 1)}`)
  check('...and carries nothing of the lane beside it',
    at('audio1', 1) != at('audio0', 1) || at('audio0', 1) == at('audio1', 0))
}


console.log('\n...and the audio ARRIVES the way it really does')
{
  // The one above hands the component a clip that already holds its samples,
  // which is not how a browser ever gets there.  The real order is: the clip
  // lands with a `src` and nothing else, the main thread fetches, and the audio
  // arrives LATER as an edit on a path several levels into `data` -- which is
  // the whole of what `mediaBags` exists for (see engine/MediaResolve.load).
  //
  // Nothing covered that path, so nothing would have noticed if the patch had
  // stopped reaching the clip, or the rebuild had stopped noticing (Joseph,
  // 2026-09-20: "audio in a lane currently does not play at all").
  const N    = 4800
  const tone = new Float32Array(N).fill(0.5)

  const e = new Engine()
  await e.load({
    components: {
      l: {type: 'Lanes', x: 0, y: 0, data: {order: [0], lanes: [lane([
        {kind: 'sample', at: 0, len: 4, bars: 4, src: 'x:y', gain: 1,
          rate: 1}])]}},
      o: {type: 'AudioOut', x: 8, y: 0}},
    connections: [{srcID: 'l', srcPort: 'audio0', dstID: 'o', dstPort: 'audio'}],
  })

  const comp = e.graph.components.get('l')
  const peak = () => {
    const buf = comp.outputs.audio0
    let p = 0

    for (let v = 0; v < buf.length; v++)
      for (let ch = 0; ch < buf[v].length; ch++)
        for (let i = 0; i < buf[v][ch].length; i++)
          p = Math.max(p, Math.abs(buf[v][ch][i]))

    return p
  }

  await e.run(2)
  check('before the fetch the lane is silent, not broken', peak() == 0)

  // Exactly what MediaResolve sends: previewEdit(cid, ops) with no port, the
  // ops written at the bag's own path
  e.graph.onEdit({id: 'l', patch: [
    ['set', ['data', 'lanes', 0, 'clips', 0, '_window'], sampleWindow([tone])]]})

  check('the edit reaches the clip', !!comp.config.data.lanes[0].clips[0]._window)
  check('...and the component notices', portsOf(comp.comp, 'audio').length == 1)

  await e.run(4)
  check('...so the lane plays what was fetched', 0.4 < peak() && peak() < 0.6,
    `${peak()}`)

  // ...and it SURVIVES the next edit.  A clip list is written back WHOLE --
  // moving or resizing one clip rewrites all of them -- from a UI copy that has
  // never held a sample in its life.  So an ordinary drag threw the audio away
  // and nothing fetched it again, the main thread still holding that it had
  // been delivered: a sample played once and then never again (Joseph,
  // 2026-09-20).
  e.graph.onEdit({id: 'l', patch: [['set', ['data', 'lanes', 0, 'clips'],
    [{kind: 'sample', at: 0, len: 5, bars: 4, src: 'x:y', gain: 1, rate: 1}]]]})

  check('a clip list rewritten without the audio keeps it',
    portsOf(comp.comp, 'audio').length == 1)

  await e.run(4)
  check('...and the lane is still playing', 0.4 < peak() && peak() < 0.6,
    `${peak()}`)

  // ...whereas one pointed at another file is not: that is a different sample,
  // and what was held for the old one must not be served for it
  e.graph.onEdit({id: 'l', patch: [['set', ['data', 'lanes', 0, 'clips'],
    [{kind: 'sample', at: 0, len: 4, bars: 4, src: 'x:z', gain: 1, rate: 1}]]]})

  check('a clip pointed at another file plays nothing until that arrives',
    portsOf(comp.comp, 'audio').length == 0)

  // ...and the port goes QUIET rather than repeating its last block for ever,
  // which is what an output buffer does when nothing writes to it
  await e.run(4)
  check('...and the port is silent, not stuck', peak() == 0, `${peak()}`)
}


console.log('\nthe play region, in whatever units the content is authored in')
{
  // `off` and `span` are in bars of the content, which is what no editor marks
  // a region out in: a curve editor has t over 0..1, a piano roll has beats, a
  // step editor has steps, a wave editor has frames.  So a kind says how long
  // its content is in ITS OWN units and the conversion is written once against
  // that (Joseph, 2026-09-20: "this should not be implemented ad hoc for each
  // type but consistently").
  const CTX = {beats: 4, frames: 44100}

  // Not a SAMPLE, a NOTE pattern or a SEQUENCE, which have no play region of
  // their own to convert: each loop is its content's, and the editors mark one
  // out on the content they are already showing (see SampleKind, NoteKind).
  const held = {
    curve:  [{points: RAMP},                    1],
  }

  for (const [kind, [payload, units]] of Object.entries(held)) {
    const clip = {kind, at: 0, len: 2, bars: 2, ...payload}

    check(`a ${kind} clip is ${units} of its own units long`,
      kindOf(clip).units(clip, CTX) == units, `${kindOf(clip).units(clip, CTX)}`)

    // The whole content, with no region on the clip at all
    same(`...and with no region that is the whole of it`,
      regionOf(clip, units), {from: 0, to: units})

    // ...and the round trip: the back half, out and back in the same units
    const back = {from: units / 2, to: units}
    const set  = regionTo(clip, back, units)
    const got  = regionOf({...clip, ...set}, units)

    check(`...a region set in them comes back in them`,
      Math.abs(got.from - back.from) < 1e-9 &&
      Math.abs(got.to - back.to) < 1e-9, json(got))

    // ...landing on the same phase the DSP reads, which is the only thing the
    // clip itself stores
    check(`...and it IS the phase the DSP plays`,
      Math.abs(offOf({...clip, ...set}) / 2 - 0.5) < 1e-9)
  }

  // A sequence is a pattern: its loop is its own, in bars, and a clip keeps a
  // phase into it as a note clip does -- trim its left edge and the events stay
  // where they were in time
  const seq = {kind: 'seq', at: 0, len: 2, off: 0.5, notes: [],
    play: {from: 0, bars: 1}}
  check('a seq clip is as long as its loop', barsOf(seq, 4) == 1)
  check('...and keeps its phase into it', offOf(seq, 4) == 0.5)

  // A region cannot be shortened out of existence, whatever the units
  const thin = regionTo({bars: 2, len: 2}, {from: 0, to: 0}, 16)
  check('a region dragged to nothing keeps the shortest there is',
    thin.span == MIN_LEN, `${thin.span}`)
}


console.log('\na note clip is as long as its own content says')
{
  // A placed clip's `len` is how much LANE it covers, and its content is as
  // long as its pattern's loop.  Reading the content's length off the wrong
  // one squeezed a four-bar pattern into one, and a one-bar clip was right by
  // accident (Joseph, 2026-09-20).
  const two = {kind: 'note', at: 0, len: 2, play: {from: 0, bars: 2},
    notes: [{t: 6, dur: 1, note: 60, vel: 1}]}   // ...in the SECOND bar

  check('two bars of 4 is eight beats of content',
    KINDS.note.loop(two, 4).len == 8)

  // The note is laid onto a voice at the beat it was written at, which is the
  // half of this that `prepare` answers for
  const prep = KINDS.note.prepare(two, {nv: 1, beats: 4})

  check('the note is laid at beat 6 of them',
    activeAt(prep.slots[0], 6.1)?.t == 6)
  check('...and nothing is at beat 2', !activeAt(prep.slots[0], 2))

  // ...and `play` turns a phase back into that beat, which is the other half:
  // three quarters of the way through the content IS beat 6 of 8
  // TWICE, because the gate is held down on the onset sample itself so that two
  // notes butted together retrigger the envelope downstream (see noteSched.emit)
  const on = ph => {
    const out = [[new Float32Array(1), new Float32Array(1),
      new Float32Array(1), new Float32Array(1)]]
    const st  = {...KINDS.note.lane({nv: 1}), n: 1}
    const ctx = {bps: [0.01], rand: new Random(1)}

    KINDS.note.play({clip: two, prep}, ph, out, 0, st, ctx)
    KINDS.note.play({clip: two, prep}, ph, out, 0, st, ctx)

    return out[0][GATE][0]
  }

  check('the gate is up three quarters of the way in', 0 < on(6.1 / 8),
    `${on(6.1 / 8)}`)
  check('...and down a quarter of the way in', !on(2 / 8), `${on(2 / 8)}`)

  // ...and a loop that starts late in the pattern plays from there: a position
  // is how far into the LOOP it is, so beat 6 of a loop from beat 4 is 2 in
  const late = KINDS.note.prepare({...two, play: {from: 4, bars: 1}},
    {nv: 1, beats: 4})

  check('a loop from beat 4 has beat 6 two beats in',
    activeAt(late.slots[0], 2.1)?.t == 2)
}


console.log('\nthe play region names a window of the FILE')
{
  // The loop range set in the sample editor comes back as the clip's `off` and
  // `span` -- the same two numbers the curve editor's markers move -- and has
  // to land on the audio it was drawn around (Joseph, 2026-09-20).
  //
  // It only can while the clip's CONTENT is the file: the region is measured in
  // bars of the content, so with the content a bar long whatever the file, half
  // way in was half a BAR in and a short sample had already finished.  Which is
  // why a dropped sample's length now comes from its duration (see
  // SampleUI.barsOf).
  //
  // 120bpm, 4/4, 48k: one bar is two seconds, so a bar of content is 96000
  // frames.  The second half of this file is the loud half.
  // The transport has only run a few blocks when this is measured, so what is
  // heard is the region's START and nothing else -- which is the whole point:
  // the region decides WHERE IN THE FILE the clip begins.
  const BAR   = 96000
  const back  = new Float32Array(BAR)      // loud in its second half
  const front = new Float32Array(BAR)      // ...and this one in its first

  back.fill(1, BAR >> 1)
  front.fill(1, 0, BAR >> 1)

  const play = async (clip, chans) => {
    const e = new Engine()
    await e.load({
      components: {
        l: {type: 'Lanes', x: 0, y: 0, data: {order: [0], lanes: [lane([clip])]}},
        o: {type: 'AudioOut', x: 8, y: 0}},
      connections: [{srcID: 'l', srcPort: 'audio0', dstID: 'o', dstPort: 'audio'}],
    })

    e.graph.onEdit({id: 'l',
      patch: [['set', ['data', 'lanes', 0, 'clips', 0, '_window'], sampleWindow(chans)]]})
    await e.run(8)

    const buf = e.graph.components.get('l').outputs.audio0
    let p = 0

    for (let v = 0; v < buf.length; v++)
      for (let ch = 0; ch < buf[v].length; ch++)
        for (let i = 0; i < buf[v][ch].length; i++)
          p = Math.max(p, Math.abs(buf[v][ch][i]))

    return p
  }

  // A sample clip's loop is its DOCUMENT's: where it starts, in seconds of the
  // audio, and how long one time round is, in bars.  Not the clip's own
  // `off`/`span`, which is how a curve is windowed -- a sample clip carries
  // neither, and carrying both is what made one repeat at the product of the
  // two (Joseph, 2026-09-23, and see engine/sampleDoc.js).
  //
  // 120bpm, 4/4, 48k: a bar is two seconds, so half a bar of file is one.
  const wav = (from, bars = 1) => ({kind: 'sample', at: 0, len: 1,
    src: 'x:y', gain: 1, rate: 1, play: {from, bars}})

  check('a region over the back half starts in the back half',
    1 === await play(wav(1, 0.5), [back]))
  check('...and one over the front half starts in the front',
    0 === await play(wav(0, 0.5), [back]))

  // The same two the other way up, so neither can pass by drawing its answer
  // from the file rather than from the region
  check('...which is the file talking, not the region',
    0 === await play(wav(1, 0.5), [front]))
  check('no region at all starts at the top', 1 === await play(wav(0), [front]))

  // ...and the file NOT being a bar long is the ordinary case, not the odd one:
  // a clip saved before its length came from the file has whatever length it
  // was given, and the tempo can move under any of them.  The region still has
  // to name the same audio the block DRAWS, which is a share of the file (see
  // SampleUI.paintWave, which indexes the peaks by phase).
  //
  // This is the test that was missing.  The two above set `off` and `span` by
  // hand on a clip whose `bars` was chosen to match the file, which is the one
  // case where measuring the region in musical time and measuring it in frames
  // give the same answer -- so a DSP doing the first and a painter doing the
  // second looked identical (Joseph, 2026-09-21: "how are you missing this in
  // the tests?").
  const short = new Float32Array(BAR >> 4)     // a sixteenth of a bar long
  short.fill(1, short.length >> 1)

  const eighth = {kind: 'sample', at: 0, len: 1, src: 'x:y', gain: 1, rate: 1}
  const secs   = short.length / 48000

  // Where a loop STARTS is seconds of the audio, so it names the same audio at
  // any tempo and whatever the clip's length -- which is the whole reason it is
  // not bars.  Measured in musical time it only landed right while the clip's
  // length happened to match the file's (Joseph, 2026-09-21: "how are you
  // missing this in the tests?").
  check('a loop starting in the back half of a SHORT file plays it',
    1 === await play({...eighth, play: {from: secs / 2, bars: 1}}, [short]),
    'silent')
  check('...and one starting at the front, silence',
    0 === await play({...eighth, play: {from: 0, bars: 1}}, [short]))
  check('...and with no loop at all it plays from the top',
    0 === await play(eighth, [short]))

  // ...and what happens PAST the audio, which is that it goes round again.
  // With the content as long as the audio, one repetition IS the file and the
  // next starts as this one ends; with the content twice that, the file plays
  // twice within every repetition.  It used to fall silent unless a `loop`
  // switch was on -- a third account of what the play region already says
  // (Joseph, 2026-09-22).
  const solid = new Float32Array(BAR >> 1)          // half a bar, all of it
  solid.fill(1)

  const quietIn = async clip => {
    const e = new Engine()
    await e.load({
      components: {
        l: {type: 'Lanes', x: 0, y: 0, data: {order: [0], lanes: [lane([clip])]}},
        o: {type: 'AudioOut', x: 8, y: 0}},
      connections: [{srcID: 'l', srcPort: 'audio0', dstID: 'o', dstPort: 'audio'}],
    })

    e.graph.onEdit({id: 'l',
      patch: [['set', ['data', 'lanes', 0, 'clips', 0, '_window'], sampleWindow([solid])]]})

    const buf = e.graph.components.get('l').outputs.audio0
    let all = 0, off = 0

    for (let b = 0; b < 1500; b++) {                // ...a touch over two bars
      await e.run(1)

      for (let i = 0; i < buf[0][0].length; i++, all++)
        if (Math.abs(buf[0][0][i]) < 0.5) off++
    }

    return off / all
  }

  const fit  = {kind: 'sample', at: 0, len: 4, src: 'x:y',
    play: {from: 0, bars: 0.5}}
  const fits  = await quietIn(fit)
  const stale = await quietIn({...fit, play: {from: 0, bars: 1}})

  check('a clip as long as its audio plays with no gap in it',
    fits < 0.02, `${(fits * 100).toFixed(1)}% silent`)
  // ...and a loop LONGER than its audio is silence for the rest of it, because
  // the loop length is the period and the audio is what is in it.  One loop
  // point, not two: the audio used to go round again at its own end as well,
  // which is a second repeat inside the first and is where a quarter-note loop
  // came to repeat at an eighth (Joseph, 2026-09-23).  A loop that should turn
  // over twice as often is a loop set to half the length.
  check('...and one twice that long plays its audio once, then silence',
    0.45 < stale && stale < 0.55, `${(stale * 100).toFixed(1)}% silent`)
}


console.log('\na sample clip repeats at its document`s loop, and nothing else')
{
  // 120bpm, 4/4, 48k: a bar is two seconds, so a one-second file is half a bar.
  const CTX = {rate: 48000, bpm: 120, beats: 4}

  check('a one-second file is half a bar at 120',
    KINDS.sample.barsOfAudio(48000, CTX) == 0.5)
  check('...a quarter of one at 60', KINDS.sample.barsOfAudio(48000,
    {...CTX, bpm: 60}) == 0.25)
  check('...and twice as long at half the tempo',
    KINDS.sample.barsOfAudio(96000, CTX) == 1)

  // HOW OFTEN a sample clip repeats is its document's loop length, in bars, and
  // it is not stored anywhere else.  Nothing derives it, nothing keeps it in
  // step, and a `bars` left on the clip by an older build is ignored rather
  // than read -- which is what stopped a stale one winning (Joseph,
  // 2026-09-23).
  const secs = 0.40816                         // a quarter note at 147
  const doc  = {regions: [{id: 1, at: 0, from: 0, to: secs}],
    play: {from: 0, bars: 0.25}, slip: 0, seq: 2}
  const one  = {kind: 'sample', at: 0, len: 4, src: 'x:y', ...doc}

  check('the clip repeats at the loop the document sets', barsOf(one) == 0.25,
    barsOf(one))
  check('...at any tempo, because bars are not seconds', barsOf(one) == 0.25)
  check('...and a stale content length on the clip is not read',
    barsOf({...one, bars: 2}) == 0.25, barsOf({...one, bars: 2}))

  // ...and moving the loop is the whole of what changes it
  check('a shorter loop repeats sooner',
    barsOf({...one, play: {from: 0, bars: 0.125}}) == 0.125)

  // A curve still carries its own, since a drawn shape is as long as it was
  // drawn and nothing else says so
  check('a curve clip still carries its own length',
    barsOf({at: 0, len: 4, bars: 2, points: []}) == 2)

  // ...and with it, its own window into that shape.  A sample has none: its
  // loop is the document's, and a `span` beside it is a second answer to how
  // long one time round is, which both get applied.  A file written while one
  // could be set still has it, and this is where it goes.
  const held = clampClip({...one, span: 0.125, off: 0.1})

  check('a leftover span on a sample clip is dropped',
    held.span === undefined, json(held.span))
  check('...and its offset, which is the lane trim, is not',
    Math.abs(held.off - 0.1) < 1e-9, held.off)
  check('a curve keeps both', clampClip({at: 0, len: 4, bars: 2, span: 1,
    off: 0.5, points: []}).span == 1)
  check('...and a clip with nothing to say covers itself once',
    barsOf({kind: 'sample', at: 0, len: 3, src: 'x:y'}) == 3)

  // The ONE thing the settle does: a document that has never had a loop gets
  // one, covering the file at the tempo it landed at.  It has to start
  // somewhere; from then on it is the document's.
  const frames = Math.round(secs * 48000)
  const bare = {kind: 'sample', at: 0, len: 1, src: 'x:y',
    regions: [{id: 1, at: 0, from: 0, to: secs}], slip: 0, seq: 2}
  const bcfg = {type: 'Lanes', data: {order: [0], lanes: [lane([bare])]}}
  const wrote = Lanes.settleBags(bcfg,
    Lanes.mediaBags(bcfg).map(b => ({...b, frames})),
    {rate: 48000, bpm: 147, beats: 4})
    .find(o => o[1][o[1].length - 1] == 'play')

  check('a clip with no loop is given one', !!wrote, json(wrote))
  check('...as long as the file at the tempo it landed at',
    wrote && Math.abs(wrote[2].bars - 0.25) < 1e-3, json(wrote?.[2]))
  check('...starting at the top of it', wrote && wrote[2].from === 0)

  // ...and one that HAS a loop is not touched, at any tempo: this is the pass
  // that used to re-measure the clip against the audio on every settle and was
  // wrong in both directions for two days
  const cfg  = {type: 'Lanes', data: {order: [0], lanes: [lane([one])]}}
  const bags = Lanes.mediaBags(cfg).map(b => ({...b, frames}))

  check('a clip with a loop is left alone', 0 == Lanes.settleBags(cfg, bags,
    CTX).length, json(Lanes.settleBags(cfg, bags, CTX)))
  check('...at every tempo', [60, 147, 200].every(bpm =>
    0 == Lanes.settleBags(cfg, bags, {...CTX, bpm}).length))

  // ...and a clip whose audio has not arrived is not guessed at
  check('a clip with no audio yet is left alone',
    Lanes.settleBags(bcfg,
      Lanes.mediaBags(bcfg).map(b => ({...b, frames: 0})), CTX).length == 0)
}


console.log('\na clip`s media holder is what it WANTS, not where it sits')
{
  // The fetch tracks a nested bag under a key, and that key used to be the
  // clip's PATH -- its index in a list.  A list moves: adding a clip to a lane
  // renumbers every clip after it, so every one of their keys went stale, the
  // old ones were swept and the new ones fetched afresh.  That is a flicker
  // through the wrong clip's waveform on every add, and a re-fetch of audio
  // nothing had lost (Joseph, 2026-09-21).
  const one = {kind: 'sample', at: 0, len: 1, bars: 1, src: 'lib:sample/a'}
  const two = {kind: 'sample', at: 4, len: 1, bars: 1, src: 'lib:sample/a'}

  check('the key does not move when the clip does',
    bagKey('L', one) == bagKey('L', {...one, at: 99}))
  check('...nor when another clip is put in front of it',
    bagKey('L', two) == bagKey('L', {...two, at: 8}))

  // Two clips on one file are ONE holder, which is one decode and one envelope
  check('two clips on one file share it', bagKey('L', one) == bagKey('L', two))

  // ...and what they ask for is the FILE.  What a clip does to it -- a gain, a
  // stretch, a region -- is read rather than rendered, so two clips playing one
  // file quite differently still want one decode (see engine/SampleSource.js).
  check('a different file does not',
    bagKey('L', one) != bagKey('L', {...one, src: 'lib:sample/b'}))
  check('...but the same file shaped differently does',
    bagKey('L', one) == bagKey('L', {...one, params: {gain: -6},
      regions: [{at: 0, from: 0, to: 1}]}))
  check('...nor the same file in another component',
    bagKey('L', one) != bagKey('M', one))
}


console.log('\na library file becomes a clip, placement and all')
{
  // A payload on its own has nowhere to be, and every reader of a lane skips a
  // clip with no length -- so a file dropped on a lane was invisible there AND
  // silent, while the fetch went and got its audio anyway (Joseph, 2026-09-20).
  const made = clipFrom('sample', {src: 'x:y', rate: 1, gain: 1}, 2)

  check('it is placed', made.at === 0)
  // It COVERS the file's length, and carries no content length of its own: a
  // sample's is its document's loop, and a second copy on the clip is what
  // there is nowhere to keep in step (see engine/kinds/index.storedBars)
  check('...and as long as the file', made.len == 2)
  check('...with no content length written on it', made.bars === undefined,
    json(made.bars))
  check('a curve, whose content IS authored, does carry one',
    clipFrom('curve', {points: []}, 2).bars == 2)
  check('...and says what it is', made.kind == 'sample')
  check('...and carries the payload', made.src == 'x:y')

  const on = new Lanes({nVoices: 1})
  on.onEdit({data: {order: [0], lanes: [lane([{...made, _window: sampleWindow([
    new Float32Array(8).fill(1)])}])]}})
  check('...so a lane runs it', portsOf(on, 'audio').length == 1)

  // A curve is the kind that says nothing, since absent means curve
  check('a curve file makes a clip with no kind on it',
    clipFrom('curve', {points: RAMP}, 3).kind === undefined)
  check('...and a file of no length still covers a bar',
    clipFrom('curve', {points: RAMP}, 0).len == 1)
}


console.log('\na sequence baked into itself')
{
  // A sequence is a pattern with no pitch, and bakes as one: the repeats laid
  // out as events and the loop the clip's whole length (see NoteKind.chop).
  // Its loop is in bars, so two events a beat apart loop every half bar.
  const seq = {notes: [{t: 0, dur: 1, vel: 1}, {t: 1, dur: 0.5, vel: 0.5}],
    play: {from: 0, bars: 0.5}}
  const at  = c => c.notes.map(n => n.t)

  // A clip of two bars: chopping lays the four repeats out flat, so what the
  // clip PLAYS becomes what it IS
  const two = chopTo({kind: 'seq', at: 0, len: 2, ...seq})

  same('a repeat is baked out into events', at(two), [0, 1, 2, 3, 4, 5, 6, 7])
  same('...lengths and velocities and all',
    two.notes.slice(0, 4).map(n => [n.dur, n.vel]),
    [[1, 1], [0.5, 0.5], [1, 1], [0.5, 0.5]])
  same('...and the clip stops repeating', two.play, {from: 0, bars: 2})
  check('...still a sequence', two.kind == 'seq')

  // A clip that stops part-way through a pass keeps the events it reached
  same('a partial pass is baked as far as it plays',
    at(chopTo({kind: 'seq', at: 0, len: 0.75, ...seq})), [0, 1, 2])

  // ...in a bar of another size too: in 3/4 half a bar is a beat and a half
  same('...in whatever the bar is',
    at(chopTo({kind: 'seq', at: 0, len: 2, ...seq}, 3)),
    [0, 1, 1.5, 2.5, 3, 4, 4.5, 5.5])

  // Nothing to bake leaves the clip alone, as a sample reference does
  const bare = {kind: 'seq', at: 0, len: 1, notes: [], play: {from: 0, bars: 1}}
  check('a sequence with no events is left as it is', chopTo(bare) === bare)
}


console.log('\nONE lane, all three ports, all at once')
{
  // The whole point of Lanes: a lane is a track, not "an automation lane" or
  // "a note lane".  Four kinds on one row, none overlapping, each feeding the
  // port its kind says and none of them reaching another (see docs/Lanes.md).
  const N    = 4800
  const tone = new Float32Array(N).fill(0.5)

  const mixed = [
    {at: 0, len: 2, bars: 2, points: RAMP},                     // curve -> auto
    {kind: 'note', at: 2, len: 2, play: {from: 0, bars: 2},
      notes: [{t: 0, dur: 1, note: 60, vel: 0.8}]},             // note  -> note
    {kind: 'seq', at: 4, len: 2, play: {from: 0, bars: 0.25},
      notes: [{t: 0, dur: 1, vel: 1}]},                         // seq   -> note
    {kind: 'sample', at: 6, len: 2, bars: 2, src: 'x:y',
      gain: 1, rate: 1, _window: sampleWindow([tone])},                      // sample -> audio
  ]

  const comp = new Lanes({nVoices: 4, nextSeed: () => 1})
  comp.onEdit({data: {order: [0], lanes: [lane(mixed)]}})

  const [auto] = portsOf(comp, 'auto'), [note] = portsOf(comp, 'note')
  const [audio] = portsOf(comp, 'audio')

  check('the curve clip is on the auto path', portsOf(comp, 'auto').length == 1)
  check('...both the note and the seq clip on the note path',
    portsOf(comp, 'note').length == 1 && note.clips.length == 2,
    `${note?.clips?.length}`)
  check('...and the sample on the audio path',
    portsOf(comp, 'audio').length == 1 && audio.clips.length == 1)

  // ...and the clips did not leak across.  Each path holds only its own kinds.
  const kinds = list => [...new Set(list.map(c => (c.clip ?? c).kind ?? 'curve'))]

  same('the auto path holds curves alone', kinds(auto.clips), ['curve'])
  same('the note path holds the two note kinds',
    kinds(note.clips).sort(), ['note', 'seq'])
  same('the audio path holds samples alone',
    kinds(audio.clips), ['sample'])

  // One lane, three ports declared -- and only the note one roots a domain,
  // because only that one carries voices
  const ports = Lanes.polyPorts({data: {order: [0], lanes: [lane(mixed)]}})
  same('a mixed lane roots one domain, on its note port',
    ports.map(p => p.port), ['note0'])
}


console.log('\na lane or a clip switched off')
{
  // Off, a lane plays nothing and every port of it is zero -- including the
  // one it WAS playing into, whose buffer is reused block to block and would
  // otherwise go on holding the last block written (Joseph, 2026-09-24)
  const clips = [{at: 0, len: 8, bars: 8, points: [{t: 0, v: 0.6}, {t: 1, v: 0.6}]}]
  const comp  = new Lanes()
  const ctx   = makeCtx(48000, 1)
  ctx.voices  = [{active: true, on: true}]
  ctx.bps.fill(120 / 60 / 48000)
  ctx.bpm.fill(120)
  ctx.beat    = 1

  const buf = {auto0: [new Float32Array(ctx.bps.length)],
    note0: [[0, 1, 2, 3].map(() => new Float32Array(ctx.bps.length).fill(0.5))]}

  comp.onEdit({data: {lanes: [lane(clips)], order: [0]}})
  comp.process(lanesInputs(), buf, ctx)
  const was = buf.auto0[0][0]

  comp.onEdit({data: {lanes: [{...lane(clips), disabled: true}], order: [0]}})
  comp.process(lanesInputs(), buf, ctx)

  check('a lane playing is heard', Math.abs(was - 0.6) < 1e-6, `${was}`)
  check('...and switched off its curve port is zero at once',
    buf.auto0[0].every(v => !v))
  check('...and so is a note port it was not even playing into',
    buf.note0[0].every(l => l.every(v => !v)))

  // ...and so is a lane whose GROUP is off, though it is on itself
  comp.onEdit({data: {lanes: [lane(clips)], order: [0]}})
  comp.process(lanesInputs(), buf, ctx)
  comp.onEdit({data: {lanes: [{...lane(clips), group: 1}], order: [0],
    groups: {1: {name: 'G', disabled: true}}}})
  comp.process(lanesInputs(), buf, ctx)
  check('...and a lane in a group switched off is quiet too',
    buf.auto0[0].every(v => !v))

  // A clip switched off is not there: the lane plays past it as it plays any
  // gap, which is exactly the lane without it
  const two  = [{at: 0, len: 2, bars: 2, points: RAMP},
    {at: 4, len: 2, bars: 2, points: RAMP}]
  const off  = run(new Lanes(), {lanes: [lane([{...two[0], disabled: true},
    two[1]])], order: [0]}, 'auto0')
  const want = expected([two[1]], off.length)
  let worst = 0
  for (let i = 0; i < off.length; i++)
    worst = Math.max(worst, Math.abs(off[i] - want[i]))

  check('a clip switched off plays as though it were not there', worst < 1e-6,
    worst.toExponential(2))
}


console.log('\nan edit does not retrigger a note that is sounding')
{
  // Every edit rebuilt each note lane's voices fresh, so the note under the
  // play head read as a new one and its gate went down and up again: a drag
  // anywhere in the stack retriggered every held note, every frame (Joseph,
  // 2026-09-24)
  const long = {kind: 'note', at: 0, len: 4, play: {from: 0, bars: 4},
    notes: [{t: 0, dur: 16, note: 60, vel: 0.8}]}
  const curve = {at: 0, len: 4, bars: 4, points: RAMP}
  const data  = () => ({order: [0, 1], lanes: [lane([long]), lane([{...curve}])]})

  const onsets = edit => {
    const comp = new Lanes({nVoices: 1, nextSeed: () => 1})
    const ctx  = makeCtx(48000, 1)
    ctx.voices = [{active: true, on: true}]
    ctx.bps.fill(120 / 60 / 48000)
    ctx.bpm.fill(120)
    ctx.pools = new Map([['note0', {voices: [{}]}]])
    ctx.beat  = 0

    const out = {note0: [[0, 1, 2, 3].map(() => new Float32Array(ctx.bps.length))],
      auto1: [new Float32Array(ctx.bps.length)]}
    let n = 0, was = 0

    comp.onEdit({data: data()})
    for (let b = 0; b < 200; b++) {
      if (edit) comp.onEdit({data: data()})
      comp.process(lanesInputs(), out, ctx)
      for (const v of out.note0[0][GATE]) {
        if (0 < v && !(0 < was)) n++
        was = v
      }
      for (let i = 0; i < ctx.bps.length; i++) ctx.beat += ctx.bps[i]
    }

    return n
  }

  check('one held note is one onset, edits or not',
    onsets(false) == 1 && onsets(true) == 1, `${onsets(false)} / ${onsets(true)}`)
}


console.log('\nthe curve DSP is the spine, sample for sample')
{
  // The component against `clips.valueAt`, which is what Automation played
  // through too and what the editor draws through.  The oracle is the spine
  // rather than the old class: the class is retired, and the spine is the
  // thing that must not drift anyway (see engine/clips.js).
  const clips = [{at: 0, len: 2, bars: 2, points: RAMP},
    {at: 4, len: 4, bars: 2, points: RAMP}]

  const lanesOut = run(new Lanes(), {lanes: [lane(clips)], order: [0]}, 'auto0')
  const autoOut  = expected(clips, lanesOut.length)

  // Sample for sample, reported as a worst case rather than as the samples:
  // there are tens of thousands of them and a passing check has nothing to say.
  //
  // To a tolerance and not exactly.  The DSP accumulates the beat per sample
  // across blocks and this walks the same sum in one pass, so the two drift
  // apart in the last bits of a double -- which is float addition, not a
  // difference of opinion about what the lane plays.
  let worst = 0
  for (let i = 0; i < Math.max(lanesOut.length, autoOut.length); i++)
    worst = Math.max(worst,
      Math.abs((lanesOut[i] ?? NaN) - (autoOut[i] ?? NaN)) || 0)

  check('every sample agrees, gaps and repeats included', worst < 1e-5,
    `worst ${worst.toExponential(2)} over ${lanesOut.length} samples`)
  check('...and it is not trivially silent', lanesOut.some(v => 0 < v))

  // A lane with nothing on it is not built at all -- no search, no output
  const idle = new Lanes()
  idle.onEdit({data: {lanes: [lane([])], order: [0]}})
  check('a lane with no clips is never run', !idle.ports.length)

  // ...nor is one holding only kinds this phase does not play
  const other = new Lanes()
  other.onEdit({data: {lanes: [lane([{kind: 'sample', at: 0, len: 4, src: 'x'}])],
    order: [0]}})
  check('a lane with no CURVE clips puts nothing on `auto`',
    !portsOf(other, 'auto').length)
}


console.log('\noverlapping clips: the later start plays, the earlier carries on')
{
  // Clips may overlap (Joseph, 2026-10-01).  The rule stated the naive way,
  // NOT through the layering the DSP and `valueAt` share: of the clips
  // covering a position the one starting latest, a tie to the one placed last
  // (stored later); in a gap, what the clip that ended last ended on.
  const DOWN = [{t: 0, v: 1}, {t: 1, v: 0.5}]
  const clips = [
    {id: 1, at: 0, len: 4, bars: 2, points: RAMP},    // under all of these
    {id: 2, at: 1, len: 1, bars: 1, points: DOWN},    // inside it: A resumes
    {id: 4, at: 3, len: 2, bars: 1, points: DOWN},    // over its end
    {id: 3, at: 3, len: 1, bars: 1, points: RAMP},    // same start, placed
                                                      // after, an older id
    {id: 5, at: 6, len: 1, bars: 1, points: DOWN}]    // after a gap

  const naive = x => {
    const on = clips.filter(c => c.at <= x && x < c.at + c.len)
    if (on.length) {
      const c = on.reduce((a, b) => b.at >= a.at ? b : a)
      return kindOf(c).valueAt(c, phaseOf(c, x))
    }

    const done = clips.filter(c => c.at + c.len <= x)
    if (!done.length) return 0
    return endValues([done.reduce((a, b) =>
      b.at + b.len > a.at + a.len ? b : a)])[0]
  }

  // A sample on an edge is either side of it as the two sums drift in their
  // last bits, which at a jump is the whole jump -- not a disagreement
  const edges = clips.flatMap(c => [c.at, c.at + c.len])
  const near  = x => edges.some(e => Math.abs(x - e) < 1e-6)

  // 6.5 bars: past every overlap and into the gap, short of the lane's end
  const out = run(new Lanes(), {lanes: [lane(clips)], order: [0]}, 'auto0',
    4900)
  const perSample = 120 / 60 / 48000
  let beat = 0, worst = 0, spine = 0

  for (let i = 0; i < out.length; i++) {
    beat += perSample
    const want = naive(beat / 4)
    if (!near(beat / 4)) worst = Math.max(worst, Math.abs(out[i] - want))
    spine = Math.max(spine, Math.abs(valueAt(sortClips(clips), beat / 4) - want))
  }

  check('the DSP plays the later start, the earlier resuming past it',
    worst < 1e-5, `worst ${worst.toExponential(2)} over ${out.length} samples`)
  check('...and `valueAt` says the same', spine < 1e-9,
    `worst ${spine.toExponential(2)}`)
  check('...over long enough to reach the gap', 26 < out.length / 24000,
    `${out.length / 96000} bars`)

  // ...and an editor placement cuts nothing it lands on
  const put = insert(clips.slice(0, 1), {id: 9, at: 1, len: 1, points: DOWN})
  check('a clip put over another leaves it whole',
    put.length == 2 && put[0].len == 4 && put[1].at == 1)
}


console.log('\noverlapping NOTE clips hand over the same way')
{
  // A pattern under a shorter one: its notes under the top clip are not
  // played, and the ones after it are.  Beats: A's 64 at bar 1.5 is covered by
  // B, its 67 at bar 2.5 is not.
  const n = (t, note) => ({t, dur: 1, note, vel: 0.8})
  const A = {id: 1, kind: 'note', at: 0, len: 4, play: {from: 0, bars: 4},
    notes: [n(0, 60), n(6, 64), n(10, 67)]}
  const B = {id: 2, kind: 'note', at: 1, len: 1, play: {from: 0, bars: 1},
    notes: [n(0, 72)]}

  const comp = new Lanes({nVoices: 1, nextSeed: () => 1})
  const ctx  = makeCtx(48000, 1)
  ctx.voices = [{active: true, on: true}]
  ctx.bps.fill(120 / 60 / 48000)
  ctx.bpm.fill(120)
  ctx.pools = new Map([['note0', {voices: [{}]}]])
  ctx.beat  = 0

  const out = {note0: [[0, 1, 2, 3].map(() => new Float32Array(ctx.bps.length))]}
  const hits = []
  let was = 0

  comp.onEdit({data: {order: [0], lanes: [lane([A, B])]}})
  // 3 bars: 12 beats at 120
  for (let b = 0; b < 12 * 24000 / ctx.bps.length; b++) {
    comp.process(lanesInputs(), out, ctx)
    const g = out.note0[0][GATE], f = out.note0[0][FREQ]
    for (let i = 0; i < g.length; i++) {
      if (0 < g[i] && !(0 < was)) hits.push(Math.round(freqToNote(f[i])))
      was = g[i]
    }
    for (let i = 0; i < ctx.bps.length; i++) ctx.beat += ctx.bps[i]
  }

  same('the top clip plays its note, the covered one is skipped, the rest resume',
    hits, [60, 72, 67])
}


console.log('\n...and so do SAMPLE clips, the earlier one picking up in its file')
{
  // A ramp four seconds long under a constant half a bar long: past the top
  // clip the ramp is read from where it would have been all along, not from
  // where it was covered.  Bars at 120: two seconds.
  const R    = 48000
  const ramp = Float32Array.from({length: 4 * R}, (_, i) => i / (4 * R))
  const low  = new Float32Array(R).fill(-1)
  const A = {id: 1, kind: 'sample', at: 0, len: 2, bars: 2, src: 'x:a',
    _window: sampleWindow([ramp])}
  const B = {id: 2, kind: 'sample', at: 0.5, len: 0.5, bars: 0.5, src: 'x:b',
    _window: sampleWindow([low])}

  const comp = new Lanes({nVoices: 1, nextSeed: () => 1})
  const ctx  = makeCtx(R, 1)
  ctx.voices = [{active: true, on: true}]
  ctx.bps.fill(120 / 60 / R)
  ctx.bpm.fill(120)
  ctx.beat   = 0

  const n   = ctx.bps.length
  const out = {audio0: [[new Float32Array(n), new Float32Array(n)]]}
  const got = []

  comp.onEdit({data: {order: [0], lanes: [lane([A, B])]}})
  for (let b = 0; b < 4 * R / n; b++) {
    comp.process(lanesInputs(), out, ctx)
    got.push(...out.audio0[0][0])
    for (let i = 0; i < n; i++) ctx.beat += ctx.bps[i]
  }

  // A sample in the middle of each stretch, so no edge is in doubt
  const at = bars => got[Math.round(bars * 2 * R)]
  check('before the top clip, the ramp', Math.abs(at(0.25) - 0.125) < 1e-3,
    `${at(0.25)}`)
  check('...under it, the top clip', Math.abs(at(0.75) + 1) < 1e-3, `${at(0.75)}`)
  check('...past it, the ramp where it would have been',
    Math.abs(at(1.5) - 0.75) < 1e-3, `${at(1.5)}`)
}


console.log('\na note held in a clip\'s editor sounds on that clip\'s lane')
{
  // The editor sends its pattern's path with the note, which says which lane
  // (see NoteEditor.sendPreview, Lanes.onNote).  Stopped, so nothing else plays.
  const quiet = {kind: 'note', at: 0, len: 1, play: {from: 0, bars: 1},
    notes: []}
  const comp  = new Lanes({nVoices: 2, nextSeed: () => 1})
  const ctx   = makeCtx(48000, 2)
  ctx.voices = [{active: true, on: true}, {active: true, on: true}]
  ctx.pools  = new Map([['note0', {voices: [{}, {}]}], ['note1', {voices: [{}, {}]}]])
  const out  = {}
  for (const p of ['note0', 'note1'])
    out[p] = [0, 1].map(() => [0, 1, 2, 3].map(() => new Float32Array(128)))

  comp.onEdit({data: {order: [0, 1], lanes: [lane([quiet]), lane([{...quiet}])]}})
  comp.onNote({n: 60, on: true, path: ['data', 'lanes', 1, 'clips', 0]})
  comp.process(lanesInputs('trigger'), out, ctx)

  const up = p => out[p].some(v => v[GATE].some(g => 0 < g))
  check('it sounds on lane 1', up('note1'))
  check('...and not on lane 0', !up('note0'))
  check('...claiming the voice it is on',
    ctx.pools.get('note1').voices.some(v => v.live))

  comp.onNote({n: 60, on: false, path: ['data', 'lanes', 1, 'clips', 0]})
  comp.process(lanesInputs('trigger'), out, ctx)
  check('let go, it stops', !up('note1'))
}


console.log('\n-- the block on a lane draws the DOCUMENT')
{
  // The file's own envelope: a ramp from nothing to full scale, so which part
  // of the file a column came from is readable off the column
  const COLS = 64
  const file = new Float32Array(COLS * 2)

  for (let i = 0; i < COLS; i++) {
    file[i * 2]     = -(i + 1) / COLS
    file[i * 2 + 1] = (i + 1) / COLS
  }

  const {docPeaks} = await import(join(WORK, 'ui/kinds/sample/SampleUI.js'))

  // Two seconds of file, and a clip playing the SECOND half of it
  const clip = {kind: 'sample', at: 0, len: 1, bars: 1, src: 'x:y',
    regions: [{at: 0, from: 1, to: 2}], play: {from: 0, to: 1}}

  check('a clip with no regions draws the file as it is',
    docPeaks({...clip, regions: undefined}, file, 2) === file)
  check('...and so does one with no audio fetched for it',
    !docPeaks(clip, null, 2))

  const drawn = docPeaks(clip, file, 2)

  check('the block is the length of the file\'s envelope',
    drawn.length == file.length, `${drawn.length}`)
  check('...and its first column is the file\'s MIDDLE',
    0.45 < drawn[1] && drawn[1] < 0.55, drawn[1].toFixed(3))
  check('...its last the file\'s end', 0.95 < drawn[(COLS - 1) * 2 + 1],
    drawn[(COLS - 1) * 2 + 1].toFixed(3))

  // A gain is in the picture, because it is in the sound
  const soft = docPeaks({...clip,
    regions: [{at: 0, from: 1, to: 2, fx: {gain: -6}}]}, file, 2)

  check('a gain is drawn as it is played',
    Math.abs(soft[1] / drawn[1] - 0.5012) < 0.01,
    (soft[1] / drawn[1]).toFixed(4))

  // ...and where no region covers, the block is flat: that is the silence it
  // plays, and a picture of the file there would be a picture of a lie
  const gap = docPeaks({...clip, regions: [{at: 0.5, from: 1, to: 1.5}],
    play: {from: 0, to: 1}}, file, 2)

  check('a gap draws as the silence it plays', !gap[1] && !gap[3],
    `${gap[1]}`)

  // Normalize is a gain worked out from the AUDIO, and the block has only the
  // envelope -- which answers the same question at a coarser resolution.  It
  // used to ask the window, which a block does not have: every lane holding a
  // normalized clip threw on render (Joseph, 2026-09-22).
  const norm = docPeaks({...clip,
    regions: [{at: 0, from: 1, to: 2, fx: {norm: 0}}]}, file, 2)

  check('a normalized region is drawn lifted', 0.98 < norm[(COLS - 1) * 2 + 1],
    norm[(COLS - 1) * 2 + 1].toFixed(3))
  check('...which is more than it was', drawn[(COLS - 1) * 2 + 1] <=
    norm[(COLS - 1) * 2 + 1])
  check('...and what follows it is drawn', !!gap[COLS + 4])

  // An inverted region's gain is negative, which swaps its extremes: drawn as
  // they came, its columns had nothing in them
  const inv = docPeaks({...clip,
    regions: [{at: 0, from: 1, to: 2, fx: {invert: true}}]}, file, 2)

  check('an inverted region is drawn', inv[0] < 0 && 0 < inv[1] &&
    Math.abs(inv[1] - drawn[1]) < 1e-6, `${inv[0]}, ${inv[1]}`)

  // Zoomed in past the envelope the picture reads the SAMPLES, through the
  // document exactly as the player does (see SampleUI.DocAudio): 16 frames
  // at 8 a second, a ramp so the frame a read came from is its value
  const {DocAudio} = await import(join(WORK, 'ui/kinds/sample/SampleUI.js'))
  const RATE = 8
  const ramp = Float32Array.from({length: 16}, (_, i) => i / 16)
  const read = (fx, at = 0.5 * 8, chans = [ramp]) => new DocAudio({...clip,
    regions: [{at: 0, from: 1, to: 2, fx}]}, chans, RATE).valueAt(at)
  const near = (a, b) => Math.abs(a - b) < 1e-6
  const plain = new DocAudio({kind: 'sample'}, [ramp], RATE)

  check('a file as it is, frame for frame', plain.over == 16 &&
    near(plain.valueAt(5), ramp[5]) && near(plain.frameAt(0.5), 8))
  check('...between two frames, between their samples',
    near(plain.valueAt(5.5), (ramp[5] + ramp[6]) / 2))
  check('...and mono, the channels summed as the envelope sums them',
    near(new DocAudio({kind: 'sample'}, [ramp, new Float32Array(16)], RATE)
      .valueAt(5), ramp[5] / 2))

  const tail = new DocAudio(clip, [ramp], RATE)
  check('a region reads the file where it says', tail.over == 8 &&
    near(tail.valueAt(0), ramp[8]) && near(tail.valueAt(tail.frameAt(0.5)),
      ramp[12]), `${tail.valueAt(0)}`)
  check('...reversed, down from the frame before its end',
    near(read({reverse: true}, 0), ramp[15]))
  check('...with its gain', near(read({gain: -6}), ramp[12] * 10 ** (-6 / 20)))
  check('...inverted', near(read({invert: true}), -ramp[12]))
  check('...and nothing where no region is', new DocAudio({...clip,
    regions: [{at: 0.5, from: 1, to: 1.5}]}, [ramp], RATE).valueAt(1) === 0)

  const ext = tail.range(0, 0.5, [0, 0])
  check('the extremes of a stretch are of every frame in it',
    ext[0] === 0 && near(ext[1], ramp[11]), `${ext}`)

  // How finely the envelope resolves, in the document's frames: a FILE column,
  // not the picture's -- which spread one over several where a clip plays a
  // stretch of the file, and drew each as a block
  check('the envelope resolves a file column',
    new DocAudio({kind: 'sample'}, [ramp], RATE, 1, 4).grain == 4 &&
    new DocAudio(clip, [ramp], RATE, 1, 4).grain == 4,
    `${new DocAudio(clip, [ramp], RATE, 1, 4).grain}`)
  check('...more of the document\'s where a region is stretched out',
    new DocAudio({...clip, regions: [{at: 0, from: 1, to: 2,
      fx: {stretch: 2}}]}, [ramp], RATE, 1, 4).grain == 8)
}


console.log('\na whole stack saves in row order')
{
  const {SAVABLE} = await import(join(WORK, 'engine/mediaSave.js'))
  const a = {name: 'kick', color: '#DA0007', clips: [{kind: 'curve', at: 0, len: 1}]}
  const b = {name: 'hat', clips: []}
  const out = JSON.parse(SAVABLE.Lanes.data({data: {lanes: [a, null, b], order: [2, 0]}}))

  check('...as its rows, no slots and no holes',
    json(out.lanes) == json([b, a]), json(out))
  check('...under its own kind', SAVABLE.Lanes.kind == 'lanes' &&
    SAVABLE.Lanes.ext == '.skwerl-lanes')
}

console.log('\na Lanes saved before it had inputs')
{
  // Saved with no `inputs` at all -- a save drops an empty one -- and added the
  // way a load adds it, past the harness's filling-in
  const e = new Engine()
  await e.load({components: {}, connections: []})
  let err = null

  try {
    e.graph.command('add-comp', {id: 'l', config: {type: 'Lanes', outputs: {},
      state: {}, data: {lanes: [{name: '', clips: []}], order: [0]}}})
  } catch (x) {err = x}

  const l = e.graph.components.get('l')
  check('it loads', !err && l, `${err}`)
  check('...playing a loop, the default', l?.config.inputs.play.value == 'loop')
}

console.log('\na clip is named by an id, never by where it is')
{
  // One per clip in a Lanes, from `clipSeq`, never handed out twice; kept by
  // a clip moved or edited, new for a copy, a paste and a split's other half
  // (see engine/clips.withIds)
  const c = (at, id) => ({at, len: 1, points: RAMP, ...(id ? {id} : {})})
  const d = idClips({lanes: [{clips: [c(0), c(2)]}, {clips: [c(0)]}]})
  same('a Lanes written before ids is numbered', d.lanes.map(l =>
    l.clips.map(k => k.id)), [[1, 2], [3]])
  check('...and counts on from there', d.clipSeq == 4)
  same('...and numbering it again changes nothing',
    json(idClips(JSON.parse(json(d)))), json(d))

  const [a, b] = d.lanes[0].clips
  const moved  = {...a, at: 5}
  const got = withIds(d, [[0, [b]], [1, [d.lanes[1].clips[0], moved]]])
  same('a clip moved to another lane keeps its id',
    got.lists[1][1].map(k => k.id), [3, 1])

  const copy = withIds(d, [[0, [a, b, {...a, at: 4}]]])
  same('...and a copy of one beside it takes the next',
    copy.lists[0][1].map(k => k.id), [1, 2, 4])
  same('a pasted clip, with no id, takes the next',
    withIds(d, [[1, [d.lanes[1].clips[0], c(3)]]]).lists[0][1].map(k => k.id),
    [3, 4])
  same('the second half of a split takes the next', withIds(d, [[0,
    [{...a, len: 0.5}, {...a, at: 0.5, len: 0.5}, b]]]).lists[0][1]
    .map(k => k.id), [1, 4, 2])

  // A deleted clip's number is not handed to the next one made
  const gone = {...d, lanes: [{clips: [a]}, {clips: []}], clipSeq: 4}
  same('a number is never handed out twice',
    withIds(gone, [[1, [c(1)]]]).lists[0][1].map(k => k.id), [4])
  check('...and `ids` says what each clip handed in is called',
    copy.ids.get(a) == 1)
}


console.log('\nthe audio of a sample clip lands where the clip IS')
{
  // A decode takes long enough for lanes to be deleted under it.  Written
  // where the clip was when it was asked for, it landed on a lane that was
  // gone -- `null.clips` in the worker -- or on a clip that was now another
  // (Joseph, 2026-10-01).  Asked again when the audio is ready, it goes where
  // the clips are then (see MediaResolve.nestBag).
  const {default: resolveMedia} =
    await import(join(WORK, 'engine/MediaResolve.js'))
  const clip  = src => ({kind: 'sample', at: 0, len: 1, src})
  const graph = {components: {ln: {type: 'Lanes', data: {order: [0, 1, 2, 3],
    lanes: [0, 1, 2, 3].map(n => ({name: '', clips: [clip(`user:sample/s${n}.wav`)]}))}}}}
  const writes = []
  const job = resolveMedia(graph, {previewEdit: (id, ops) =>
    writes.push(...ops.map(o => json(o[1].slice(0, 5))))})

  Patch.apply(graph.components.ln, Lanes.stripData(graph.components.ln, [0, 2]).patch)
  await job

  const now = Lanes.mediaBags(graph.components.ln).map(b => json(b.at))
  same('written only where the clips are now', [...new Set(writes)].sort(),
    now.sort())
}


done('lanes-comp')


// --- the harness -------------------------------------------------------------
// Every sample of one lane over enough blocks to reach past both clips and the
// gap between them.  The ctx is test/automation.js's, so what the two
// components are given is the same thing in the same units.
function run(comp, data, port, blocks = 256) {
  const ctx = makeCtx(48000, 1)
  ctx.voices    = [{active: true, on: true}]
  ctx.lastVoice = 0
  ctx.bps.fill(120 / 60 / 48000)
  ctx.bpm.fill(120)

  comp.onEdit({data})

  const buf = {[port]: [new Float32Array(ctx.bps.length)]}
  const out = []
  ctx.beat  = 0

  for (let b = 0; b < blocks; b++) {
    comp.process(lanesInputs(), buf, ctx)
    out.push(...buf[port][0])
    for (let i = 0; i < ctx.bps.length; i++) ctx.beat += ctx.bps[i]
  }

  return out
}


// What the lane SHOULD put out, read straight off the spine at the same
// positions the DSP reaches.  The bar is 4 beats and the tempo 120, which is
// what `run` sets up.
function expected(clips, n) {
  const sorted = sortClips(clips)
  const ends   = endValues(sorted)
  const out    = []

  const perSample = 120 / 60 / 48000          // beats per sample
  let beat = 0

  for (let i = 0; i < n; i++) {
    beat += perSample
    out.push(valueAt(sorted, beat / 4, ends))
  }

  return out
}


// A patch applied to a copy of `data`, as the mirror applies one to a config
function apply(data, ops) {
  const root = {data: JSON.parse(JSON.stringify(data))}
  Patch.apply(root, ops)
  return root.data
}
