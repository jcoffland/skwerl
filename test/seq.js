// The Beat Seq as one lane of steps, and the seq clip that holds the same thing
// on a Lanes lane: one sequence shape, `{steps, div, vels, lens}`, whose loop is
// its steps at its step size (see docs/BeatSeq_Clips.md, src/audio/BeatSeq.js,
// src/engine/seqData.js and src/engine/clipKinds.js, SeqClip).
//
//   node test/seq.js
//
// Run test/build.sh first.
import {join} from 'path'
import {installGlobals, makeCtx, summarize, Engine, WORK, lanesInputs} from './lib/harness.js'
import {check, same, done} from './lib/check.js'

await installGlobals()

const {default: BeatSeq} = await import(join(WORK, 'audio/BeatSeq.js'))
const {default: Lanes}   = await import(join(WORK, 'audio/Lanes.js'))
const {BLANK_SEQ, MAX_STEPS, stepBeats, loopBeats, nearestDiv, seqsOf} =
  await import(join(WORK, 'engine/seqData.js'))
const {barsOf, edgeTo} = await import(join(WORK, 'engine/clips.js'))
const {configFor}      = await import(join(WORK, 'engine/faces.js'))
const {hasStrips}      = await import(join(WORK, 'engine/strips.js'))
const {default: registry} = await import(join(WORK, 'engine/ComponentRegistry.js'))
const {elPath, elValue, elDataPath} =
  await import(join(WORK, 'components/uiElement.js'))
const {SAVABLE}  = await import(join(WORK, 'engine/mediaSave.js'))
const {mediaData, DROP_COMP} = await import(join(WORK, 'engine/mediaDrop.js'))
const {default: media} = await import(join(WORK, 'engine/MediaRegistry.js'))


const RATE  = 48000
const GATE  = 0, VEL = 2   // note lanes (engine/note.js)
const BLOCK = 128
const BPM   = 120
const BPS   = BPM / (60 * RATE)
const BEAT  = 1 / BPS      // samples a beat

const seq = (steps, div, vels, lens = []) => ({steps, div, vels, lens})
const r3  = x => +x.toFixed(3)


// A Beat Seq on its own, with a note output of `voices` voices.  `beat` is
// where the song is when it starts.
function setup(data, {play = 'loop', voices = 1, beat = 0} = {}) {
  const ctx = makeCtx(RATE, voices)
  ctx.voices = Array.from({length: voices}, (_, i) => ({active: !i, on: !i}))
  ctx.bps.fill(BPS)
  ctx.bpm.fill(BPM)
  ctx.beat = beat

  const bs = new BeatSeq(ctx)
  bs.onEdit({data})

  const outputs = {note: Array.from({length: voices}, () =>
    Array.from({length: 4}, () => new Float32Array(BLOCK)))}

  const inputs = {
    phase: Object.assign([new Float32Array(BLOCK)], {connected: false}),
    gate:  Object.assign([new Float32Array(BLOCK)], {connected: false}),
    play,
  }

  return {ctx, bs, inputs, outputs, phase: 0, rate: 1, was: 0}
}

const one = (s, opts) => setup({patterns: [s], pattern: 0}, opts)


// Run `blocks` blocks.  Every onset seen on voice 0 as {beat, vel}, and how
// many samples the gate was up.  Where the gate was is kept across runs, so a
// step still sounding when a run ends is not an onset in the next.  `gate(beat)` drives the gate input where one
// is given; a wired phase advances at `s.rate` beats a song beat, continuous
// across blocks -- a clock that restarts every block runs backwards.
function run(s, blocks, gate) {
  const hits = []
  let was = s.was, high = 0

  if (gate) s.inputs.gate.connected = true

  for (let b = 0; b < blocks; b++) {
    for (let i = 0; i < BLOCK; i++) {
      if (gate) s.inputs.gate[0][i] = gate(s.ctx.beat + i * BPS)
      if (s.inputs.phase.connected)
        s.inputs.phase[0][i] = (s.phase += BPS * s.rate) % 1
    }

    s.bs.process(s.inputs, s.outputs, s.ctx)

    const out = s.outputs.note[0]
    for (let i = 0; i < BLOCK; i++) {
      const g = out[GATE][i]
      if (0 < g && !was)
        hits.push({beat: r3(s.ctx.beat + i * BPS), vel: r3(out[VEL][i])})
      if (0 < g) high++
      was = g
    }

    s.ctx.beat += BLOCK * BPS
  }

  s.was = was
  return {hits, beats: hits.map(h => h.beat), vels: hits.map(h => h.vel), high}
}

const blocksFor = beats => Math.ceil(beats * BEAT / BLOCK)


console.log('what a sequence is')
{
  same('a blank one is 16 sixteenths', BLANK_SEQ(),
    {steps: 16, div: '1/16', vels: [], lens: []})
  check('...a new one every time', BLANK_SEQ() != BLANK_SEQ())

  check('a step is its division', stepBeats({div: '1/8'}) == 0.5 &&
    Math.abs(stepBeats({div: '1/8T'}) - 1 / 3) < 1e-12)
  check('...and a division this build does not know is a 16th',
    stepBeats({div: 'nope'}) == 0.25 && stepBeats(undefined) == 0.25)
  check('the loop is its steps at its step size',
    loopBeats(seq(3, '1/4')) == 3 && loopBeats(seq(16, '1/16')) == 4)
  check('...and never less than one step', loopBeats(seq(0, '1/8')) == 0.5)

  // By ratio, so a step is as far from half its length as from twice it
  same('the nearest division to a step that is none',
    [0.25, 0.75, 1.2, 0.3].map(nearestDiv), ['1/16', '1/8D', '1/2T', '1/8T'])
  check('...and no step at all is a 16th', nearestDiv(0) == '1/16')
}


console.log('\nthe clock is the step size')
{
  // Four quarter-note steps: one bar, an onset on every beat that has velocity
  const s = one(seq(4, '1/4', [1, 0, 0.5, 0]))
  const got = run(s, blocksFor(8.5))

  same('onsets land on the beat', got.beats, [0, 2, 4, 6, 8])
  same('...carrying the step velocity', got.vels, [1, 0.5, 1, 0.5, 1])

  same('an eighth note step halves the spacing',
    run(one(seq(4, '1/8', [1, 1, 1, 1])), blocksFor(2.2)).beats,
    [0, 0.5, 1, 1.5, 2])
  same('...and an eighth triplet is three to the beat',
    run(one(seq(3, '1/8T', [1, 1, 1])), blocksFor(1.1)).beats,
    [0, 0.333, 0.667, 1])
}


console.log('\nthe steps are the loop')
{
  // Three steps at a quarter: the pattern comes round every three beats, and
  // a value past `steps` is kept but never played
  const s = one(seq(3, '1/4', [1, 0, 0, 1]))
  same('it wraps on its own length', run(s, blocksFor(9.5)).beats, [0, 3, 6, 9])
  check('...and the value past it is kept', s.bs.seq.vels.length == 4)

  // A pattern of one step retriggers on every pass, though the step it is on
  // never changes: the pass count is what says it came round
  same('one step, every pass', run(one(seq(1, '1/4', [1])), blocksFor(3.1)).beats,
    [0, 1, 2, 3])
}


console.log('\na step is held for its length')
{
  const held = lens => run(one(seq(4, '1/4', [1], lens)), blocksFor(1)).high

  // The gate drops for one sample at the onset, then holds
  const full = held([]), half = held([0.5])
  check('a whole step holds to the next onset', Math.abs(full - BEAT) < 3,
    `${full} of ${BEAT}`)
  check('...half a step, half as long', Math.abs(half - BEAT / 2) < 3,
    `${half} of ${BEAT / 2}`)
}


console.log('\nungated, the looping modes lock to the song')
{
  // Started a beat into the song, a one-hit bar waits for the next bar line
  // rather than playing from wherever it was added
  const late = one(seq(4, '1/4', [1, 0, 0, 0]), {beat: 1})
  same('a loop plays on the song`s own grid', run(late, blocksFor(8)).beats,
    [4, 8])

  // There and back: the last step and the first are each played twice, once on
  // the way out and once coming back
  const b = one(seq(4, '1/4', [1, 0.25, 0.5, 0.75]), {play: 'bounce'})
  same('bounce runs forward, then back', run(b, blocksFor(7.5)).vels,
    [1, 0.25, 0.5, 0.75, 0.75, 0.5, 0.25, 1])

  for (const play of ['trigger', 'one-shot'])
    check(`${play} has nothing to start it`,
      run(one(seq(4, '1/4', [1, 1, 1, 1]), {play}), blocksFor(2)).hits.length
        == 0)
}


console.log('\na gate starts it from the top')
{
  const pat = seq(4, '1/4', [1, 0.5, 0.5, 0.5])

  // Held from beat 1.5 to 3.5: a loop starts on the edge and stops on the fall
  const loop = run(one(pat), blocksFor(10), b => 1.5 <= b && b < 3.5 ? 1 : 0)
  same('a loop plays from the rising edge', loop.beats, [1.5, 2.5])
  same('...from the first step', loop.vels, [1, 0.5])

  // Trigger runs its steps out whatever the gate does after the edge
  const trig = run(one(pat, {play: 'trigger'}), blocksFor(10),
    b => 1 <= b && b < 1.5 ? 1 : 0)
  same('trigger runs once through, gate or no gate', trig.beats, [1, 2, 3, 4])

  // One-shot runs once, and stops on the fall
  const shot = run(one(pat, {play: 'one-shot'}), blocksFor(10),
    b => 1 <= b && b < 2.5 ? 1 : 0)
  same('one-shot stops when the gate falls', shot.beats, [1, 2])

  const held = run(one(pat, {play: 'one-shot'}), blocksFor(10),
    b => 1 <= b ? 1 : 0)
  same('...and held, still plays only once', held.beats, [1, 2, 3, 4])
}


console.log('\na wired phase is the clock')
{
  // A phase is a per-beat position; its deltas are what is counted
  const s = one(seq(4, '1/4', [1, 1, 1, 1]))
  s.inputs.phase.connected = true
  same('at the song`s rate, the song`s beats', run(s, blocksFor(3.1)).beats,
    [0, 1, 2, 3])

  const slow = one(seq(4, '1/4', [1, 1, 1, 1]))
  slow.inputs.phase.connected = true
  slow.rate = 0.5
  same('...at half, every other beat', run(slow, blocksFor(6.1)).beats,
    [0, 2, 4, 6])
}


console.log('\npatterns')
{
  const data = pattern => ({pattern, patterns: [
    seq(4, '1/4', [1, 1, 1, 1]),
    seq(4, '1/8', [1, 0, 0, 0]),
  ]})

  const s = setup(data(0))
  same('the pattern on show plays', run(s, blocksFor(2.1)).beats, [0, 1, 2])

  // A setting is never a reason to start over: the head keeps its place and
  // carries on at the new pattern's step size.  The step it was on sounds out
  // rather than being cut or retriggered.
  const pos = s.bs.head.pos
  s.bs.onEdit({data: data(1)})
  check('switching keeps where the head was', s.bs.head.pos == pos, `${pos}`)
  check('...and takes the new pattern`s step size', s.bs.rate == 2)

  const after = run(s, blocksFor(6)).beats
  check('...whose loop is its own, two beats', after.length &&
    after.every((b, i) => !i || Math.abs(b - after[i - 1] - 2) < 1e-3),
    JSON.stringify(after))

  const lost = setup({patterns: [seq(3, '1/4', [1])], pattern: 5})
  check('a pattern that is not there is the first', lost.bs.seq.steps == 3)

  const none = setup({patterns: [], pattern: 0})
  check('...and no patterns at all is a blank one',
    none.bs.seq.steps == 16 && none.bs.rate == 4)
}


console.log('\none note out')
{
  // No pitch, and no voice of its own: the same note on every active voice
  const s = one(seq(1, '1/4', [0.8]), {voices: 2})
  run(s, 2)
  const [v0, v1] = s.outputs.note
  check('the active voice gets the gate and the velocity',
    v0[GATE][BLOCK - 1] == 1 && r3(v0[VEL][BLOCK - 1]) == 0.8)
  check('...and an inactive one nothing', v1[GATE].every(x => !x))
  check('...with no pitch', v0[1].every(x => !x))
  check('it is voiceless', BeatSeq.config.voiceless === true)
}


console.log('\nthe face')
{
  const data = {pattern: 1, patterns: [seq(4, '1/4', [1]), seq(3, '1/8', [])]}
  const c = configFor('BeatSeq', data)

  same('three inputs', Object.keys(c.inputs), ['phase', 'gate', 'play'])
  same('...and one output, a note', Object.keys(c.outputs), ['note'])
  check('the play mode defaults to loop', c.inputs.play.value == 'loop')
  check('not a strip component', !hasStrips(registry.BeatSeq) &&
    c.ui.every(el => el.grow == undefined))

  const sel = c.ui.find(el => el.ui == 'select')
  check('the play select is on the face', sel?.input == 'play')
  same('...beside a dot for every port', c.ui.filter(el => el.ui == 'port')
    .map(el => el.input ?? el.output), ['phase', 'gate', 'note'])

  // The step view follows the pattern on show, and writes where it reads
  const el = c.ui.find(el => el.ui == 'beatseq')
  same('the step view addresses the pattern on show', elPath(el, c.data),
    ['patterns', 1])
  same('...which is what it draws', elValue(c, el), data.patterns[1])
  same('...and what it writes', elDataPath(c, el), ['data', 'patterns', 1])
  check('...a sequence may be dropped on it', el.media?.includes('seq'))

  same('the step size is the pattern`s own', c.controls?.[0]?.path,
    ['patterns', '@pattern', 'div'])
}


console.log('\nfiles')
{
  // A file is a list of sequences, each with its step size
  const now = {seq: 1, patterns: [seq(4, '1/8', [1]), seq(3, '1/4T', [])]}
  same('a current file is read as it is', seqsOf(now), now.patterns)

  // ...older ones had one step size for the whole file, or none at all
  same('a file-level step size goes into every pattern without one',
    seqsOf({div: '1/8', patterns: [{steps: 4}, {steps: 2, div: '1/4'}]})
      .map(p => p.div), ['1/8', '1/4'])
  same('...and none anywhere is a 16th',
    seqsOf({patterns: [{steps: 4}]})[0].div, '1/16')
  same('a bare sequence is a file of one',
    seqsOf({steps: 8, vels: [1]}), [seq(8, '1/16', [1])])
  same('...and nothing is nothing', [seqsOf({}), seqsOf(null)], [[], []])

  const bad = seqsOf({patterns: [{steps: 99999, div: 'x', vels: [2, 'a', -1],
    lens: [null, 0.5]}, {steps: 0}]})
  check('whatever a file says, a sequence is playable',
    bad[0].steps == MAX_STEPS && bad[1].steps == 1 && bad[0].div == '1/16')
  same('...its values held to 0-1', [bad[0].vels, bad[0].lens],
    [[1, 0, 0], [0, 0.5]])

  // Save writes every pattern, and reading it back gives them all
  const comp = {type: 'BeatSeq', data: {pattern: 1, patterns: now.patterns}}
  const out  = JSON.parse(SAVABLE.BeatSeq.data(comp))
  check('saved as a .skwerl-seq', SAVABLE.BeatSeq.ext == '.skwerl-seq' &&
    SAVABLE.BeatSeq.kind == 'seq')
  same('...every pattern, round trip', seqsOf(out), now.patterns)

  // Dropped on the grid, a file is a Beat Seq with its sequences as patterns
  const was = media.json
  const drop = async file => {
    media.json = async () => file
    try {return await mediaData('user:seq/beat.skwerl-seq')}
    finally {media.json = was}
  }

  check('a sequence file drops as a Beat Seq', DROP_COMP.seq == 'BeatSeq')
  same('...holding the file`s sequences, the first on show',
    await drop({div: '1/8', patterns: [{steps: 4, vels: [1]}]}),
    {patterns: [seq(4, '1/8', [1])], pattern: 0})
  same('...and an empty file a blank one', await drop({patterns: []}),
    {patterns: [BLANK_SEQ()], pattern: 0})
}


console.log('\na seq clip loops its steps through its length')
{
  // A Lanes lane of seq clips, as the arrangement plays it
  const lane = (clips, barBeats = 4) => {
    const ctx = makeCtx(RATE, 1)
    ctx.voices = [{active: true, on: true}]
    ctx.bps.fill(BPS)
    ctx.bpm.fill(BPM)
    ctx.barBeats = barBeats
    ctx.pools = new Map([['note0', {voices: [{}]}]])

    const comp = new Lanes(ctx)
    comp.onEdit({data: {order: [0], lanes: [{name: '', clips}]}})

    const out = {note0: [[0, 1, 2, 3].map(() => new Float32Array(BLOCK))]}
    return {ctx, comp, out}
  }

  const play = ({ctx, comp, out}, beats) => {
    const hits = []
    let was = 0

    // Played once from the top: what is after the clip is the question, and a
    // Lanes loops at its end otherwise (see audio/Lanes.where)
    for (let b = 0; b < blocksFor(beats); b++) {
      comp.process(lanesInputs('trigger', true), out, ctx)
      for (let i = 0; i < BLOCK; i++) {
        const g = out.note0[0][GATE][i]
        if (0 < g && !was)
          hits.push({beat: r3(ctx.beat + i * BPS), vel: r3(out.note0[0][VEL][i])})
        was = g
      }
      ctx.beat += BLOCK * BPS
    }

    return {beats: hits.map(h => h.beat), vels: hits.map(h => h.vel)}
  }

  // Two quarter-note steps are a two-beat loop, repeated through a clip two
  // bars long -- and nothing after it
  const two = seq(2, '1/4', [1, 0.5])
  const clip = {kind: 'seq', at: 0, len: 2, seq: two}
  const got = play(lane([clip]), 10)

  same('the loop repeats through the clip', got.beats, [0, 1, 2, 3, 4, 5, 6, 7])
  same('...every pass from its first step', got.vels,
    [1, 0.5, 1, 0.5, 1, 0.5, 1, 0.5])
  check('its content is its loop, in bars', barsOf(clip, 4) == 0.5 &&
    barsOf(clip, 3) == 2 / 3)

  // A clip that ends part-way through a pass stops there
  const cut = play(lane([{kind: 'seq', at: 0, len: 0.625,
    seq: seq(4, '1/4', [1, 1, 1, 1])}]), 6)
  same('a clip ending mid-pass plays what it reaches', cut.beats, [0, 1, 2])

  // The step size is the sequence's, whatever the bar is: a bar of 3/4 holds
  // three quarter-note steps
  const waltz = play(lane([{kind: 'seq', at: 0, len: 1,
    seq: seq(1, '1/4', [1])}], 3), 4)
  same('...in a bar of any size', waltz.beats, [0, 1, 2])

  // No phase into it: trim the left edge and the steps start again from the
  // first, where the clip now starts
  const four = {kind: 'seq', at: 0, len: 2, seq: seq(4, '1/4', [1, 0.25, 0.5, 0.75])}
  const trim = edgeTo(four, 'l', 0.25)
  check('a trimmed clip keeps no offset', trim.at == 0.25 && !('off' in trim),
    JSON.stringify(trim))
  const t = play(lane([trim]), 5.5)
  same('...and plays from its first step, where it now starts',
    t.vels.slice(0, 5), [1, 0.25, 0.5, 0.75, 1])
  same('...on the beats it now covers', t.beats.slice(0, 5), [1, 2, 3, 4, 5])
}


console.log('\nin a running graph')
{
  // Its note on one wire into an envelope, gating noise
  const graph = vels => ({
    components: {
      seq: {type: 'BeatSeq', x: 0, y: 0,
        data: {patterns: [seq(4, '1/16', vels)], pattern: 0}},
      nz:  {type: 'Noise', x: 8, y: 0},
      env: {type: 'ADSREnvelope', x: 12, y: 0,
        inputs: {attack: {value: 0.001}, release: {value: 0.01}}},
      out: {type: 'AudioOut', x: 16, y: 0},
    },
    connections: [
      {srcID: 'seq', srcPort: 'note', dstID: 'env', dstPort: 'gate'},
      {srcID: 'nz', srcPort: 'audio', dstID: 'env', dstPort: 'audio'},
      {srcID: 'env', srcPort: 'audio', dstID: 'out', dstPort: 'audio'},
    ],
  })

  const peak = async vels => {
    const e = new Engine()
    await e.load(graph(vels))
    const got = summarize(e.run(200))
    return got.nan ? NaN : Math.max(...got.peak)
  }

  const on = await peak([1, 1, 1, 1]), off = await peak([])
  check('its note gates what it is wired to', 0 < on, `${on}`)
  check('...and a pattern of rests leaves it shut', off == 0, `${off}`)
}


done('seq')
