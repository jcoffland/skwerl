// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The Beat Seq, and the seq clip that holds the same thing on a Lanes lane: one
// sequence shape, `{notes: [{t, dur, vel, ...}], play: {from, bars}}` -- a
// one-row piano roll's pattern, with no pitch (see docs/Clip_Kinds.md,
// src/audio/BeatSeq.js and src/engine/kinds/SeqKind.js).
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
const {SeqKind}  = await import(join(WORK, 'engine/kinds/SeqKind.js'))
const {KINDS}    = await import(join(WORK, 'engine/kinds/index.js'))
const {stepBeats, nearestDiv, isSteps, stepsToEvents} =
  await import(join(WORK, 'engine/seqSteps.js'))
const {barsOf, edgeTo} = await import(join(WORK, 'engine/clips.js'))
const {configFor}      = await import(join(WORK, 'engine/faces.js'))
const {hasStrips}      = await import(join(WORK, 'engine/strips.js'))
const {default: registry} = await import(join(WORK, 'engine/ComponentRegistry.js'))
const {SAVABLE}  = await import(join(WORK, 'engine/mediaSave.js'))
const {mediaData, DROP_COMP} = await import(join(WORK, 'engine/mediaDrop.js'))
const {default: media} = await import(join(WORK, 'engine/MediaRegistry.js'))


const RATE  = 48000
const GATE  = 0, VEL = 2   // note lanes (engine/note.js)
const BLOCK = 128
const BPM   = 120
const BPS   = BPM / (60 * RATE)
const BEAT  = 1 / BPS      // samples a beat

// An event at `t` beats, and a sequence of them looping over `bars`
const ev  = (t, vel = 1, dur = 1) => ({t, dur, vel})
const pat = (bars, ...notes) => ({notes, play: {from: 0, bars}})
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
    bank:  Object.assign([new Float32Array(BLOCK)], {connected: false}),
  }

  return {ctx, bs, inputs, outputs, phase: 0, rate: 1, was: 0}
}

const one = (p, opts) => setup({banks: [p], bank: 0}, opts)


// Run `blocks` blocks.  Every onset seen on voice 0 as {beat, vel}, and how
// many samples the gate was up.  Where the gate was is kept across runs, so an
// event still sounding when a run ends is not an onset in the next.
// `gate(beat)` drives the gate input where one is given; a wired phase
// advances at `s.rate` beats a song beat, continuous across blocks -- a clock
// that restarts every block runs backwards.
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
  same('a blank one is a bar with nothing in it', SeqKind.blank(),
    {notes: [], play: {from: 0, bars: 1}})
  check('...a new one every time', SeqKind.blank() != SeqKind.blank())
  check('it plays on the note port', KINDS.seq.out == 'note' &&
    SeqKind.port === KINDS.note)

  // Whatever it is handed, a sequence is one to play: an event with no time or
  // no length is none, its values are held to 0-1, and a pitch is not its
  same('...cleaned of what it cannot play', SeqKind.clean({notes: [
    {t: -1, dur: 1}, {t: 0, dur: 0}, {t: 'x', dur: 1},
    {t: 1, dur: 0.5, vel: 2, pres: 0.5, chance: -1, note: 60}],
  play: {bars: -2}}),
  {notes: [{t: 1, dur: 0.5, vel: 1, pres: 0.5, chance: 0}],
    play: {from: 0, bars: 1}})
}


console.log('\nthe steps it used to be')
{
  check('a step was its division', stepBeats({div: '1/8'}) == 0.5 &&
    Math.abs(stepBeats({div: '1/8T'}) - 1 / 3) < 1e-12)
  check('...and a division this build does not know was a 16th',
    stepBeats({div: 'nope'}) == 0.25 && stepBeats(undefined) == 0.25)

  // By ratio, so a step is as far from half its length as from twice it
  same('the nearest division to a step that is none',
    [0.25, 0.75, 1.2, 0.3].map(nearestDiv), ['1/16', '1/8D', '1/2T', '1/8T'])
  check('...and no step at all is a 16th', nearestDiv(0) == '1/16')

  same('told apart from events', [{steps: 4}, {vels: []}, pat(1), null]
    .map(isSteps), [true, true, false, false])

  // Each step with a velocity is an event as long as its length; a rest, or
  // a step of no length, is nothing -- neither raised a gate
  same('a row of steps is the events it played',
    stepsToEvents({steps: 4, div: '1/4', vels: [1, 0, 0.5, 1],
      lens: [1, 1, 0.5, 0]}),
    pat(1, ev(0), ev(2, 0.5, 0.5)))
  check('...its loop the steps at their size, in the song`s bars',
    stepsToEvents({steps: 3, div: '1/4'}, 3).play.bars == 1 &&
    stepsToEvents({steps: 3, div: '1/4'}, 4).play.bars == 0.75)
}


console.log('\nevents at their own time')
{
  // A bar with two events: an onset on each that repeats with the bar
  const got = run(one(pat(1, ev(0), ev(2, 0.5))), blocksFor(8.5))
  same('onsets land where the events are', got.beats, [0, 2, 4, 6, 8])
  same('...carrying their velocity', got.vels, [1, 0.5, 1, 0.5, 1])

  same('...wherever that is: off the grid too',
    run(one(pat(1, ev(0.3), ev(1.7))), blocksFor(5)).beats, [0.3, 1.7, 4.3])
}


console.log('\nthe loop is its own')
{
  // Three quarters of a bar: the pattern comes round every three beats, and an
  // event past the loop is kept but never played
  const s = one(pat(0.75, ev(0), ev(3)))
  same('it wraps on its own length', run(s, blocksFor(9.5)).beats, [0, 3, 6, 9])
  check('...and the event past it is kept', s.bs.pats[s.bs.on].notes.length == 2)

  // One event filling its loop retriggers on every pass, though the event it
  // is on never changes: the pass count is what says it came round
  same('one event, every pass',
    run(one(pat(0.25, ev(0))), blocksFor(3.1)).beats, [0, 1, 2, 3])
}


console.log('\nan event is held for its length')
{
  const held = dur => run(one(pat(1, ev(0, 1, dur))), blocksFor(1)).high

  // The gate drops for one sample at the onset, then holds
  const full = held(1), half = held(0.5)
  check('a beat long holds for a beat', Math.abs(full - BEAT) < 3,
    `${full} of ${BEAT}`)
  check('...half a beat, half as long', Math.abs(half - BEAT / 2) < 3,
    `${half} of ${BEAT / 2}`)

  // One row: an event starting inside another cuts it short, and is heard
  const over = run(one(pat(1, ev(0, 1, 2), ev(1, 0.5))), blocksFor(2))
  same('one starting inside another is heard', over.vels, [1, 0.5])
  check('...the first cut where it starts', Math.abs(over.high - 2 * BEAT) < 4,
    `${over.high} of ${2 * BEAT}`)
}


console.log('\nungated, the looping modes lock to the song')
{
  // Started a beat into the song, a one-hit bar waits for the next bar line
  // rather than playing from wherever it was added
  const late = one(pat(1, ev(0)), {beat: 1})
  same('a loop plays on the song`s own grid', run(late, blocksFor(8)).beats,
    [4, 8])

  // There and back: the last event and the first are each played twice, once
  // on the way out and once coming back
  const b = one(pat(1, ev(0), ev(1, 0.25), ev(2, 0.5), ev(3, 0.75)),
    {play: 'bounce'})
  same('bounce runs forward, then back', run(b, blocksFor(7.5)).vels,
    [1, 0.25, 0.5, 0.75, 0.75, 0.5, 0.25, 1])

  for (const play of ['trigger', 'one-shot'])
    check(`${play} has nothing to start it`,
      run(one(pat(1, ev(0), ev(1)), {play}), blocksFor(2)).hits.length == 0)
}


console.log('\na gate starts it from the top')
{
  const p = pat(1, ev(0), ev(1, 0.5), ev(2, 0.5), ev(3, 0.5))

  // Held from beat 1.5 to 3.5: a loop starts on the edge and stops on the fall
  const loop = run(one(p), blocksFor(10), b => 1.5 <= b && b < 3.5 ? 1 : 0)
  same('a loop plays from the rising edge', loop.beats, [1.5, 2.5])
  same('...from the first event', loop.vels, [1, 0.5])

  // Trigger runs its events out whatever the gate does after the edge
  const trig = run(one(p, {play: 'trigger'}), blocksFor(10),
    b => 1 <= b && b < 1.5 ? 1 : 0)
  same('trigger runs once through, gate or no gate', trig.beats, [1, 2, 3, 4])

  // One-shot runs once, and stops on the fall
  const shot = run(one(p, {play: 'one-shot'}), blocksFor(10),
    b => 1 <= b && b < 2.5 ? 1 : 0)
  same('one-shot stops when the gate falls', shot.beats, [1, 2])

  const held = run(one(p, {play: 'one-shot'}), blocksFor(10),
    b => 1 <= b ? 1 : 0)
  same('...and held, still plays only once', held.beats, [1, 2, 3, 4])
}


console.log('\na wired phase is the clock')
{
  // A phase is a per-beat position; its deltas are what is counted
  const p = pat(1, ev(0), ev(1), ev(2), ev(3))
  const s = one(p)
  s.inputs.phase.connected = true
  same('at the song`s rate, the song`s beats', run(s, blocksFor(3.1)).beats,
    [0, 1, 2, 3])

  const slow = one(p)
  slow.inputs.phase.connected = true
  slow.rate = 0.5
  same('...at half, every other beat', run(slow, blocksFor(6.1)).beats,
    [0, 2, 4, 6])
}


console.log('\npatterns')
{
  const data = bank => ({bank, banks: [
    pat(1, ev(0), ev(1), ev(2), ev(3)),
    pat(0.5, ev(0)),
  ]})

  const s = setup(data(0))
  same('the pattern on show plays', run(s, blocksFor(2.1)).beats, [0, 1, 2])

  // A setting is never a reason to start over: the head keeps its place and
  // carries on over the new pattern's loop
  const pos = s.bs.head.pos
  s.bs.onEdit({data: data(1)})
  check('switching keeps where the head was', s.bs.head.pos == pos, `${pos}`)
  check('...and takes the new pattern`s loop', s.bs.len == 2)

  // The event the head lands inside is an onset where it lands, late, as a
  // roll's is on a bank switch -- which is a question still open (see
  // docs/Clip_Kinds.md)
  same('...which it plays, every two beats', run(s, blocksFor(6)).beats,
    [2.101, 4, 6, 8])

  const lost = setup({banks: [pat(0.75, ev(0))], bank: 5})
  check('a pattern that is not there is the first', lost.bs.len == 3)

  const none = setup({banks: [], bank: 0})
  check('...and no patterns at all is a blank one',
    none.bs.len == 4 && !none.bs.slots.length)
}


console.log('\nbanks')
{
  // Three banks, told apart by where their one event is
  const data = {bank: 0, banks: [0, 1, 2].map(b => pat(1, ev(b)))}
  const s    = setup(data)
  const pick = v => {s.inputs.bank.connected = true; s.inputs.bank[0].fill(v)}

  same('unwired, the bank on show plays', run(s, blocksFor(4.1)).beats, [0, 4])

  // Thirds of [0, 1], the top one reaching 1 itself
  pick(0.5)
  same('a wired bank picks by its share of [0, 1]',
    run(s, blocksFor(5)).beats, [5, 9])
  pick(1)
  check('...the last one up to 1 itself', (run(s, 1), s.bs.on == 2))
  pick(0.66)
  check('...each an equal third', (run(s, 1), s.bs.on == 1))
  pick(-1)
  check('...and below 0 the first', (run(s, 1), s.bs.on == 0))

  // At once, on the block, and the head carrying on where it was: the switch
  // is no gate edge
  const t = setup(data)
  run(t, blocksFor(1.5))
  const pos = t.bs.head.pos
  t.inputs.bank.connected = true
  t.inputs.bank[0].fill(0.9)
  t.bs.process(t.inputs, t.outputs, t.ctx)
  check('a switch takes the next block, the head kept',
    t.bs.on == 2 && Math.abs(t.bs.head.pos - pos - BLOCK * BPS) < 1e-9,
    `${t.bs.on} ${pos} ${t.bs.head.pos}`)

  // The roll is told where the head is AND which bank it is in
  let sent = null
  t.ctx.update = (i, bytes) => sent = new Float32Array(bytes.buffer.slice(0))
  t.bs.update({state: {pattern: {_index: 1}}}, t.ctx)
  check('the head goes out with the bank playing',
    sent?.length == 2 && sent[1] == 2 && Math.abs(sent[0] - t.bs.head.pos) < 1e-6,
    `${sent}`)

  // ...and unwired, -1 for whichever is on show: its index would go stale the
  // moment the editor switched, and read as another bank playing until the
  // next of these
  t.inputs.bank.connected = false
  t.bs.process(t.inputs, t.outputs, t.ctx)
  t.bs.update({state: {pattern: {_index: 1}}}, t.ctx)
  check('...or -1, where nothing picks it', sent[1] == -1, `${sent}`)
}


console.log('\none note out')
{
  // No pitch, and no voice of its own: the same note on every active voice
  const s = one(pat(0.25, ev(0, 0.8)), {voices: 2})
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
  const data = {bank: 1, banks: [pat(1, ev(0)), pat(0.5)]}
  const c = configFor('BeatSeq', data)

  same('four inputs', Object.keys(c.inputs), ['phase', 'gate', 'play', 'bank'])
  same('...and one output, a note', Object.keys(c.outputs), ['note'])
  check('the play mode defaults to loop', c.inputs.play.value == 'loop')
  check('not a strip component', !hasStrips(registry.BeatSeq) &&
    c.ui.every(el => el.grow == undefined))

  const sel = c.ui.find(el => el.ui == 'select')
  check('the play select is on the face', sel?.input == 'play')
  same('...beside a dot for every port', c.ui.filter(el => el.ui == 'port')
    .map(el => el.input ?? el.output), ['phase', 'gate', 'bank', 'note'])

  const el = c.ui.find(el => el.ui == 'beatseq')
  check('the sequence is on the face, where one may be dropped',
    el?.state == 'pattern' && el.media?.includes('seq'))
  check('...and no step size in the inspector', !c.controls?.length)
}


console.log('\nfiles')
{
  // A file is a list of sequences
  const now = {seq: 2, items: [pat(0.5, ev(0, 1, 0.5)), pat(1)]}
  same('a current file is read as it is', SeqKind.patternsOf(now), now.items)
  same('...and one from before sets', SeqKind.patternsOf({seq: 1,
    patterns: now.items}), now.items)

  // ...older ones were steps, with a step size on each pattern, on the file,
  // or nowhere at all, which was a 16th
  same('a file of steps is read as the events they played',
    SeqKind.patternsOf({div: '1/8', patterns: [{steps: 4, vels: [1]},
      {steps: 2, div: '1/4', vels: [0, 1]}]}),
    [pat(0.5, ev(0, 1, 0.5)), pat(0.5, ev(1))])
  same('a bare sequence is a file of one',
    [SeqKind.patternsOf({steps: 8, vels: [1]}),
      SeqKind.patternsOf(pat(1, ev(2)))],
    [[pat(0.5, ev(0, 1, 0.25))], [pat(1, ev(2))]])
  same('...and nothing is nothing',
    [SeqKind.patternsOf({}), SeqKind.patternsOf(null)], [[], []])

  // Save writes every pattern, and reading it back gives them all
  const comp = {type: 'BeatSeq', data: {bank: 1, banks: now.items}}
  const out  = JSON.parse(SAVABLE.BeatSeq.data(comp))
  check('saved as a .skwerl-seq', SAVABLE.BeatSeq.ext == '.skwerl-seq' &&
    SAVABLE.BeatSeq.kind == 'seq')
  same('...every pattern, round trip', SeqKind.patternsOf(out), now.items)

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
    {banks: [pat(0.5, ev(0, 1, 0.5))], bank: 0})
  same('...and an empty file a blank one', await drop({patterns: []}),
    {banks: [SeqKind.blank()], bank: 0})
}


console.log('\na seq clip loops through its length')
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

  // Half a bar is a two-beat loop, repeated through a clip two bars long --
  // and nothing after it
  const clip = {kind: 'seq', at: 0, len: 2, ...pat(0.5, ev(0), ev(1, 0.5))}
  const got  = play(lane([clip]), 10)

  same('the loop repeats through the clip', got.beats, [0, 1, 2, 3, 4, 5, 6, 7])
  same('...every pass from its first event', got.vels,
    [1, 0.5, 1, 0.5, 1, 0.5, 1, 0.5])
  check('its content is its loop, in bars whatever the bar',
    barsOf(clip, 4) == 0.5 && barsOf(clip, 3) == 0.5)

  // A clip that ends part-way through a pass stops there
  const cut = play(lane([{kind: 'seq', at: 0, len: 0.625,
    ...pat(1, ev(0), ev(1), ev(2), ev(3))}]), 6)
  same('a clip ending mid-pass plays what it reaches', cut.beats, [0, 1, 2])

  // A bar is the song's: in 3/4 a one-bar loop is three beats
  const waltz = play(lane([{kind: 'seq', at: 0, len: 2, ...pat(1, ev(0))}],
    3), 7)
  same('...in a bar of any size', waltz.beats, [0, 3])

  // A phase into it, as a note clip has: trim the left edge and the events
  // stay where they were in time
  const four = {kind: 'seq', at: 0, len: 2,
    ...pat(1, ev(0), ev(1, 0.25), ev(2, 0.5), ev(3, 0.75))}
  const trim = edgeTo(four, 'l', 0.25)
  check('a trimmed clip keeps its phase', trim.at == 0.25 && trim.off == 0.25,
    JSON.stringify(trim))
  const t = play(lane([trim]), 5.5)
  same('...and plays on from there, where it now starts',
    t.vels.slice(0, 5), [0.25, 0.5, 0.75, 1, 0.25])
  same('...on the beats it played on before', t.beats.slice(0, 5),
    [1, 2, 3, 4, 5])
}


console.log('\nin a running graph')
{
  // Its note on one wire into an envelope, gating noise
  const graph = p => ({
    components: {
      seq: {type: 'BeatSeq', x: 0, y: 0, data: {banks: [p], bank: 0}},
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

  const peak = async p => {
    const e = new Engine()
    await e.load(graph(p))
    const got = summarize(e.run(200))
    return got.nan ? NaN : Math.max(...got.peak)
  }

  const on  = await peak(pat(0.25, ...[0, 0.25, 0.5, 0.75].map(t =>
    ev(t, 1, 0.25))))
  const off = await peak(pat(0.25))
  check('its note gates what it is wired to', 0 < on, `${on}`)
  check('...and a pattern of nothing leaves it shut', off == 0, `${off}`)
}


done('seq')
