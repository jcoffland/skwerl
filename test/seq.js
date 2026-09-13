// The Beat Seq's lanes: patterns of their own lengths on one clock, the data
// shape they live in, and what a project drawn before lanes existed becomes
// (see src/audio/BeatSeq.js and src/engine/seqData.js).
//
//   node test/seq.js
//
// Run test/build.sh first.
import {join} from 'path'
import {installGlobals, makeCtx, summarize, Engine, WORK} from './lib/harness.js'
import {check, done} from './lib/check.js'
// Straight from src: the selection is pure and pulls in nothing the engine
// mirror exists to stand in for (cf. test/lanes.js)
import {pickBox, pickToggle, pickRun, pickBounds, pickCount, pickTrim}
  from '../src/ui/seqPick.js'

await installGlobals()

// The UI's half of the element -- from the mirror, since it reaches into the
// engine, which only imports outside a browser through build.sh's stand-ins
const {elPath, elValue, elDataPath, elListPath} =
  await import(join(WORK, 'components/uiElement.js'))

const {default: BeatSeq} = await import(join(WORK, 'audio/BeatSeq.js'))
const {upgradeSeqData, fixBeatSeqs, bankOf, seqOf} =
  await import(join(WORK, 'engine/seqData.js'))
const {stripEdit, stripWire} = await import(join(WORK, 'engine/strips.js'))
// A lane's face is laid out on the main thread, which is the side this tests
// (see engine/faces.js, configFor)
const {configFor, buildFace} = await import(join(WORK, 'engine/faces.js'))
const {stripsNeeded} = await import(join(WORK, 'engine/strips.js'))
const {default: Patch} = await import(join(WORK, 'engine/Patch.js'))


const same = (name, got, want) =>
  check(name, JSON.stringify(got) == JSON.stringify(want),
    JSON.stringify(got))

const RATE  = 48000
const GATE = 0, VEL = 2   // note lanes (engine/note.js)
const BLOCK = 128
const BPM   = 120
const BPS   = BPM / (60 * RATE)

// One lane: `steps` long, every step of `vels` at full length
const lane = (steps, vels) => ({steps, vels, lens: []})

const dataOf = (seqs, div = '1/4') => ({
  lanes: seqs.length, labels: [], div, bank: 0, banks: [{seqs}],
})


function setup(seqs, div) {
  const ctx = makeCtx(RATE, 1)
  ctx.voices    = [{active: true, on: true}]
  ctx.lastVoice = 0
  ctx.bps.fill(BPS)
  ctx.bpm.fill(BPM)

  const bs = new BeatSeq(ctx)
  bs.onEdit({data: dataOf(seqs, div)})

  // One note bundle a lane: four lanes of the note, not a gate and a vel
  // (see engine/portTypes/note.js)
  const outputs = {}
  for (let i = 0; i < seqs.length; i++)
    outputs[`note${i}`] =
      [Array.from({length: 4}, () => new Float32Array(BLOCK))]

  const inputs = {
    phase: Object.assign([new Float32Array(BLOCK)], {connected: false}),
    gate:  Object.assign([new Float32Array(BLOCK)], {connected: false}),
    play:  'loop',
  }

  return {ctx, bs, inputs, outputs, phase: 0}
}


// Run `blocks` blocks; every onset seen on each lane, as {beat, vel}.  A wired
// clock is filled here rather than once at setup: a phase is CONTINUOUS across
// blocks, and one that restarts every block is a clock running backwards.
function run(s, blocks) {
  const seen = Object.keys(s.outputs).filter(k => k.startsWith('note'))
    .map(() => [])
  let was = seen.map(() => 0)

  for (let b = 0; b < blocks; b++) {
    if (s.inputs.phase.connected)
      for (let i = 0; i < BLOCK; i++)
        s.inputs.phase[0][i] = (s.phase += BPS) % 1

    s.bs.process(s.inputs, s.outputs, s.ctx)

    for (let i = 0; i < BLOCK; i++) {
      seen.forEach((list, n) => {
        const g = s.outputs[`note${n}`][0][GATE][i]
        if (0 < g && !was[n])
          list.push({beat: +(s.ctx.beat + i * BPS).toFixed(4),
            vel: +s.outputs[`note${n}`][0][VEL][i].toFixed(3)})
        was[n] = g
      })
    }

    s.ctx.beat += BLOCK * BPS
  }

  return seen
}


console.log('one lane, quarter notes')
{
  // Four steps at 1/4, so a pattern is one bar and every onset is on a beat
  // 400 blocks is 2.13 beats, so one pass and a bit
  const s = setup([lane(4, [1, 0, 0.5, 0])])
  const [hits] = run(s, 400)

  same('onsets land on the beat', hits.map(h => h.beat), [0, 2])
  same('...carrying the step velocity', hits.map(h => h.vel), [1, 0.5])
}


console.log('\nlanes of different lengths')
{
  // One hit at the top of each: four beats long against three, so they only
  // come back together every twelve
  const s = setup([lane(4, [1, 0, 0, 0]), lane(3, [1, 0, 0])])
  const [four, three] = run(s, 2400)   // ~12.8 beats

  same('the long lane wraps on its own length',
    four.map(h => h.beat), [0, 4, 8, 12])
  same('...and the short one on its',
    three.map(h => h.beat), [0, 3, 6, 9, 12])
}


console.log('\none clock, whatever the lanes')
{
  // A wired phase is a delta, and it is integrated ONCE however many lanes read
  // it: two lanes on the same clock must onset together, not at twice the rate
  const s = setup([lane(4, [1, 1, 1, 1]), lane(4, [1, 1, 1, 1])])
  s.inputs.phase.connected = true
  const [a, b] = run(s, 400)

  same('the second lane hears exactly what the first does',
    a.map(h => h.beat), b.map(h => h.beat))
  check('...and the clock is integrated once, not once per lane',
    a.length == 3, `${a.length} onsets in 2.1 beats`)
}


console.log('\nthe step size is shared')
{
  const s = setup([lane(4, [1, 1, 1, 1]), lane(8, [1, 1, 1, 1, 1, 1, 1, 1])],
    '1/8')
  const [a, b] = run(s, 400)

  same('an eighth note step halves the spacing',
    a.map(h => h.beat).slice(0, 3), [0, 0.5, 1])
  same('...on a lane of another length too',
    a.map(h => h.beat), b.map(h => h.beat))
}


console.log('\nadding a lane leaves the others playing')
{
  const s = setup([lane(4, [1, 1, 1, 1])])
  run(s, 200)
  const at = s.bs.state[0].head.pos

  s.bs.onEdit({data: dataOf([lane(4, [1, 1, 1, 1]), lane(4, [1, 0, 0, 0])])})

  check('the lane that was there did not restart',
    s.bs.state[0].head.pos == at, `${at}`)
  check('...and the new one has a head of its own', !!s.bs.state[1])
}


console.log('\nthe old shape')
{
  const old = {patterns: [{steps: 8, vels: [1], lens: [0.5]},
    {steps: 4, vels: [], lens: []}], pattern: 1, div: '1/8'}
  const next = upgradeSeqData(old)

  check('a pattern becomes a bank of one lane', next.lanes == 1 &&
    next.banks.length == 2, JSON.stringify(next.banks?.length))
  same('...keeping its steps', next.banks[0].seqs[0],
    {steps: 8, vels: [1], lens: [0.5]})
  check('the bank on show follows `pattern`', next.bank == 1, `${next.bank}`)
  check('the step size is untouched', next.div == '1/8', next.div)
  check('`patterns` is gone', !('patterns' in next))
  check('the new shape is left alone', upgradeSeqData(next) == null)

  // What the component makes of one that reaches it anyway -- an undo that puts
  // an old component back, a paste, a library entry.  It writes the upgrade
  // back into the config, which is the copy the UI is handed.
  const ctx = makeCtx(RATE, 1)
  ctx.voices = [{active: true, on: true}]
  const bs     = new BeatSeq(ctx)
  const config = {data: {...old}}
  bs.onEdit(config)
  check('...and the component reads one directly', bs.seqs[0].steps == 4,
    `${bs.seqs[0].steps}`)
  check('...leaving the new shape behind it', !!config.data.banks &&
    !config.data.patterns)
}


console.log('\na project drawn before lanes')
{
  const project = {
    components: {
      seq: {type: 'BeatSeq', data: {patterns: [{steps: 4, vels: [1]}],
        pattern: 0, div: '1/16'}},
      lfo: {type: 'Waveshaper'},
      env: {type: 'ADSREnvelope'},
    },
    connections: [
      {srcID: 'seq', srcPort: 'gate', dstID: 'env', dstPort: 'gate'},
      {srcID: 'seq', srcPort: 'vel',  dstID: 'env', dstPort: 'velocity'},
      {srcID: 'lfo', srcPort: 'signal', dstID: 'seq', dstPort: 'rate'},
      {srcID: 'lfo', srcPort: 'signal', dstID: 'env', dstPort: 'attack'},
    ],
  }

  fixBeatSeqs(project)

  // The gate and the velocity are one port now, so the two wires that named
  // them land on the same one and the duplicate goes (see engine/seqData.js)
  same('its wires name lane 0',
    project.connections.map(c => `${c.srcPort}->${c.dstPort}`),
    ['note0->gate', 'note0->velocity', 'signal->attack'])
  check('...and what fed the rate knob is dropped with it',
    !project.connections.some(c => c.dstPort == 'rate'))
  check('the data is the lane model',
    project.components.seq.data.banks?.[0].seqs[0].steps == 4)
  check('nothing else is touched',
    project.components.lfo.data == undefined)
}


console.log('\nthe port set follows the count')
{
  const one = configFor('BeatSeq', dataOf([lane(4, [])]))
  same('one lane, one note out', Object.keys(one.outputs), ['note0'])
  check('no rate knob any more', one.inputs.rate == undefined)
  check('...and one set of inputs however many lanes',
    Object.keys(one.inputs).join() == 'phase,gate,play',
    Object.keys(one.inputs).join())

  const three = configFor('BeatSeq', dataOf([lane(4, []), lane(4, []),
    lane(4, [])]))
  same('three lanes, three notes out', Object.keys(three.outputs),
    ['note0', 'note1', 'note2'])

  const ports = three.ui.filter(el => el.ui == 'port' && el.output)
  check('every lane port is on its own row, in cells',
    ports.every(el => el.units == 'cells'), `${ports.length} ports`)
  check('...one row apart', 0 < ports[1].t - ports[0].t,
    `${(ports[1].t - ports[0].t).toFixed(3)}`)
  check('a lane port is coloured like any other', !!ports[0].color,
    ports[0].color)
}


console.log('\nadding a lane')
{
  const comp = {type: 'BeatSeq',
    ...configFor('BeatSeq', dataOf([lane(4, [1]), lane(8, [1])]))}
  const edit = stripEdit(comp, 2, 0, 1)

  Patch.apply(comp, edit.patch)

  check('the count moves', comp.data.lanes == 3, `${comp.data.lanes}`)
  same('...and the new lane has a port', Object.keys(comp.outputs).slice(-1),
    ['note2'])
  same('the lanes that were there are untouched',
    bankOf(comp.data).seqs.map(s => s.steps), [4, 8])
  check('...and the new one is a blank pattern, bag or no bag',
    seqOf(comp.data, 2).steps == 16, `${seqOf(comp.data, 2).steps}`)

  Patch.apply(comp, edit.inverse)
  check('undo puts the count back', comp.data.lanes == 2)
  check('...and takes the ports with it', !comp.outputs.gate2)
  same('...leaving the lanes as they were',
    bankOf(comp.data).seqs.map(s => s.steps), [4, 8])
}


console.log('\ndeleting one from the middle')
{
  // Three lanes, told apart by their lengths, and a second bank to check that
  // a lane's entry goes from every one of them
  const data = dataOf([lane(4, [1]), lane(8, [1]), lane(16, [1])])
  data.labels = ['kick', 'snare', 'hat']
  data.banks.push({seqs: [lane(2, []), lane(3, []), lane(5, [])]})

  const comp = {type: 'BeatSeq', ...configFor('BeatSeq', data)}
  const was  = JSON.parse(JSON.stringify(comp))
  const edit = stripEdit(comp, 1, 1)

  // What CompGraphHistory.onEdit does with one of these: apply the patch, then
  // lay the face out again.  The face is a function of the count the patch
  // carries, so it is not IN the patch -- which is what keeps a stale layout
  // off the undo stack (see engine/strips.js, stripEdit).
  const apply = ops => {
    Patch.apply(comp, ops)
    buildFace(comp.type, comp)
  }

  apply(edit.patch)

  same('the lanes above it come down a place',
    bankOf(comp.data).seqs.map(s => s.steps), [4, 16])
  same('...in every bank', comp.data.banks[1].seqs.map(s => s.steps), [2, 5])
  same('...names and all', comp.data.labels, ['kick', 'hat'])
  same('the TOP strip is the one whose port goes', Object.keys(comp.outputs),
    ['note0', 'note1'])
  check('the face loses a row too',
    comp.ui.filter(el => el.ui == 'beatseq').length == 2)

  apply(edit.inverse)
  check('undo puts the lane back, ports, face and all',
    JSON.stringify(comp) == JSON.stringify(was))
}


console.log('\nthe wires a delete moves')
{
  const comp = {type: 'BeatSeq',
    ...configFor('BeatSeq', dataOf([lane(4, []), lane(4, []), lane(4, []),
      lane(4, [])]))}
  const wire = stripWire(BeatSeq, comp, 1)

  check('the deleted lane\'s wires go', wire('note1') == null)
  same('...and the ones above come down a place',
    ['note2', 'note3'].map(wire), ['note1', 'note2'])
  same('a lane below it stays where it is',
    ['note0'].map(wire), ['note0'])
  check('...and so does a port that is no lane\'s', wire('phase') == 'phase')
}


console.log('\nwiring cannot grow it')
{
  // The spare-port rules are for a component that reveals its strips; one that
  // creates them has no spare to reach (see engine/grow.js)
  const comp = configFor('BeatSeq', dataOf([lane(4, []), lane(4, [])]))

  // A Beat Seq's lanes are explicit: they are added by asking, so no
  // reference to one ever moves the count (see engine/strips.js)
  check('a reference adds nothing',
    stripsNeeded(comp, new Set(['note1'])) == 0)
  check('...and there is no port past the last lane', !comp.outputs.gate2)
}


console.log('\nwhat cannot happen')
{
  const one = {type: 'BeatSeq', ...configFor('BeatSeq', dataOf([lane(4, [])]))}
  check('the last lane stays', stripEdit(one, 0, 1) == null)

  const full = dataOf(Array.from({length: 128}, () => lane(4, [])))
  const max  = {type: 'BeatSeq', ...configFor('BeatSeq', full)}
  check('and 128 is the ceiling', stripEdit(max, 0, 0, 1) == null)
}


console.log('\na lane added to a running graph')
{
  // The ports a lane brings with it are allocated on the edit, and the plan is
  // dropped with them: nothing here is rebuilt, and the wire made afterwards
  // has to carry audio through the lane that did not exist a moment ago
  const graph = {
    components: {
      seq: {type: 'BeatSeq', x: 0, y: 0,
        data: dataOf([lane(4, [1, 1, 1, 1])], '1/16')},
      nz:  {type: 'Noise', x: 8, y: 0},
      env: {type: 'ADSREnvelope', x: 12, y: 0,
        inputs: {attack: {value: 0.001}, release: {value: 0.01}}},
      out: {type: 'AudioOut', x: 16, y: 0},
    },
    connections: [
      {srcID: 'nz', srcPort: 'audio', dstID: 'env', dstPort: 'audio'},
      {srcID: 'env', srcPort: 'audio', dstID: 'out', dstPort: 'audio'},
    ],
  }

  const e = new Engine()
  await e.load(graph)

  const comp = e.graph.graph.components.seq
  const edit = stripEdit(comp, 1, 0, 1)

  check('one lane, so there is nothing to wire a second to',
    !e.graph.components.get('seq').outputs.note1)
  e.run(20)

  e.graph.command('edit', {id: 'seq', patch: edit.patch,
    inverse: edit.inverse})

  const node = e.graph.components.get('seq')
  check('the new lane has a buffer', !!node.outputs.note1)
  check('...as wide as the ones it was built with',
    node.outputs.note1.length == node.outputs.note0.length)

  e.graph.command('add-con',
    {srcID: 'seq', srcPort: 'note1', dstID: 'env', dstPort: 'gate'})

  check('...and the wire on it carries', !!summarize(e.run(40)).peak)
  check('nothing went wrong on the way', !summarize(e.run(20)).nan)

  // ...and taking it away again takes the wire with it, which is the grid's
  // half of the job (see Grid.delStrip)
  const gone = stripEdit(e.graph.graph.components.seq, 1, 1)
  e.graph.command('del-con',
    {srcID: 'seq', srcPort: 'note1', dstID: 'env', dstPort: 'gate'})
  e.graph.command('edit', {id: 'seq', patch: gone.patch,
    inverse: gone.inverse})

  check('the port goes with the lane', !node.outputs.note1)
  check('...and the graph still runs', !summarize(e.run(20)).nan)
}


console.log('\nwhere a lane element points')
{
  const data = dataOf([lane(4, []), lane(8, [])])
  data.bank  = 1
  data.banks.push({seqs: [lane(2, []), lane(3, [])]})

  const comp  = configFor('BeatSeq', data)
  const lanes = comp.ui.filter(el => el.ui == 'beatseq')

  same('a lane addresses its seq in the bank on show',
    elPath(lanes[1], comp.data), ['banks', 1, 'seqs', 1])
  same('...which is the pattern it draws', elValue(comp, lanes[1]),
    lane(3, []))
  same('lane 0 of the other bank is not it', elPath(lanes[0], comp.data),
    ['banks', 1, 'seqs', 0])

  // What a view WRITES through, which has to be the same place it reads from:
  // a view that names its own key cannot be used twice on one component (see
  // uiElement.elDataPath).  Rooted at the config, since that is where an edit
  // is applied -- on a compound face, to the leaf the element stands for.
  same('a lane writes where it reads', elDataPath(comp, lanes[1]),
    ['data', 'banks', 1, 'seqs', 1])

  const labels = comp.ui.filter(el => el.ui == 'text')
  same('a label addresses its own entry', elDataPath(comp, labels[1]),
    ['data', 'labels', 1])
  same('...and the list it is one of, for a whole-array write',
    elListPath(comp, labels[1]), ['data', 'labels'])

  // An element bound to nothing in particular draws the component's own
  // config.data, so both answer with the root of it
  same('an element with no subtree is the bag itself',
    elDataPath(comp, {state: 'nothing'}), ['data'])
}


// The selection is cells across the STACK, not a run on one lane, and every
// gesture on it is built from these (see src/ui/seqPick.js).  Pure, so they are
// exercised here rather than by driving a canvas with a mouse -- which is the
// same reason test/lanes.js exists for the curve editor's half.
console.log('\nwhat is picked')
{
  const of  = o => new Map(Object.entries(o).map(([k, v]) =>
    [+k, new Set(v)]))
  const out = m => Object.fromEntries([...m].map(([k, s]) =>
    [k, [...s].sort((a, b) => a - b)]))

  const four = () => 4                    // every lane four steps long
  const at   = (lane, step) => ({lane, step})

  same('a box is every cell between its corners',
    out(pickBox(new Map, at(0, 1), at(2, 2), four)),
    {0: [1, 2], 1: [1, 2], 2: [1, 2]})

  same('...added to what was there, not replacing it',
    out(pickBox(of({3: [0]}), at(0, 0), at(0, 1), four)),
    {0: [0, 1], 3: [0]})

  // Drawn from either corner: a band is dragged up and left as often as down
  // and right
  same('...whichever corner it was dragged from',
    out(pickBox(new Map, at(2, 3), at(1, 1), four)),
    {1: [1, 2, 3], 2: [1, 2, 3]})

  // The corner stays where the pointer put it -- the lanes beside a short one
  // may well be longer -- so it is the LANE that drops what it does not have
  same('a lane that is too short takes what it has',
    out(pickBox(new Map, at(0, 0), at(1, 5), i => i ? 2 : 6)),
    {0: [0, 1, 2, 3, 4, 5], 1: [0, 1]})

  same('...and one with nothing in range is left out',
    out(pickBox(new Map, at(0, 4), at(1, 5), i => i ? 2 : 6)),
    {0: [4, 5]})

  same('a toggle puts one cell in', out(pickToggle(new Map, 1, 2)), {1: [2]})
  same('...and out again', out(pickToggle(of({1: [2]}), 1, 2)), {})

  // An empty selection is an empty map, not a map of empty sets: `nPicked` is
  // what every tool switches on, and a lane left holding nothing would still
  // be a lane in it
  check('a lane emptied of picks goes with them',
    !pickToggle(of({1: [2]}), 1, 2).has(1))

  // What a gesture CARRIES, which is what makes a Ctrl-drag copy exactly what
  // a Delete would clear
  same('a run on a picked cell is the whole selection',
    out(pickRun(of({0: [1], 2: [3]}), 0, 1)), {0: [1], 2: [3]})
  same('...and on any other cell is that cell alone',
    out(pickRun(of({0: [1], 2: [3]}), 1, 1)), {1: [1]})

  same('the bounds are the block it looks like',
    pickBounds(of({1: [2, 5], 3: [4]})),
    {lane: 1, step: 2, lanes: 3, steps: 4})
  check('...and nothing has none', pickBounds(new Map) == null)

  check('cells are counted across every lane',
    pickCount(of({0: [1, 2], 4: [7]})) == 3)

  // A selection outlives the lanes it named: one deleted under it, or a stack
  // an undo shrank
  same('a trim drops what is not there any more',
    out(pickTrim(of({0: [1, 9], 5: [0]}), 2, four)), {0: [1]})

  // Nothing is shared with what it was built from, or a band would extend the
  // very selection its gesture has to be able to abandon
  const base = of({0: [1]})
  pickBox(base, at(0, 2), at(0, 3), four)
  same('a base is never written through', out(base), {0: [1]})
}


done('seq')
