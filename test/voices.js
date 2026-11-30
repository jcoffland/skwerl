// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Voice domains: who runs per-voice, and who runs once.
//
//   node test/voices.js
//
// Run test/build.sh first.  These are the properties the model was built for: a
// keyboard must not reach a patch that never asked for it, a collapse must
// actually narrow what follows it, and two note sources must keep their voices
// to themselves however their audio meets.
import {join} from 'path'
import {installGlobals, Engine, WORK, summarize} from './lib/harness.js'
import {dftMag} from './lib/measure.js'
import {basic, poly, mixed} from './lib/graphs.js'
import {check, done} from './lib/check.js'

await installGlobals()

const load = async (graph, warns) => {
  const e = new Engine()
  // Set before load: the analysis that warns runs in there
  if (warns) e.ctx.warn = m => warns.push(m)
  await e.load(graph)
  return e
}

// Deactivating a component, as the UI does it: a value with no port
const disable = (e, id, off = true) =>
  e.graph.command('set-value', {id, key: 'disabled', end: off})

const poolOf = (e, id) => e.graph.components.get(id).pool
const active = pool => pool.voices.filter(v => v.active).length
const held   = pool => pool.voices.filter(v => v.on).length
const width  = (e, id) => poolOf(e, id).voices.length
const holds  = (pool, n) => pool.voices.some(v => v.on && v.note[0] == n)

// A Shaper after `id`.  It is not linear, so what feeds it is not summed on its
// way out and nothing before it is collapsed early (see VoiceDomains.sums): the
// widths under test are the ones the graph itself asks for.
function shaped(g, id) {
  const wire = g.connections.find(c => c.srcID == id)
  g.components.shp = {type: 'Shaper', x: 0, y: 40}
  g.connections.push({srcID: 'shp', srcPort: 'audio', dstID: wire.dstID,
    dstPort: wire.dstPort})
  Object.assign(wire, {dstID: 'shp', dstPort: 'audio'})
  return g
}


// A patch with no note source is mono, whatever the keyboard is doing.  This is
// the psi-test failure: two keys used to allocate two voices, every component
// replicated into them, and an Audio Out seeing signal there marked them live
// for good -- so the patch got louder and stayed that way.
{
  const a = await load(basic())
  const b = await load(basic())

  const outA = a.run(60)
  const outB = b.run(60,
    {5: e => {e.noteOn(60); e.noteOn(64)}, 40: e => e.noteOff(60)})

  const sa = summarize(outA), sb = summarize(outB)
  check('no note source: MIDI keys change nothing', sa.sum === sb.sum,
    `${sa.peak[0].toFixed(4)} vs ${sb.peak[0].toFixed(4)}`)

  // The pool still allocates -- notes are delivered to it whether or not the
  // project asked for any.  What changed is that nothing runs there.
  check('...and everything stays in the mono domain',
    [...b.graph.components.keys()].every(id => poolOf(b, id) === b.ctx.mono))
}


// With a MIDI In the same keys do reach the patch, and stop at the collapse.
{
  const e = await load(shaped(poly(), 'flt'))
  e.run(5)
  e.noteOn(60); e.noteOn(64); e.noteOn(67)
  e.run(20)

  const pool = poolOf(e, 'midi')

  check('a MIDI In owns its own pool',
    pool !== e.ctx.mono && pool.source === e.graph.components.get('midi'))
  check('...and its width reaches downstream of it',
    poolOf(e, 'ph') === pool && poolOf(e, 'env') === pool &&
    poolOf(e, 'flt') === pool)

  // Three notes, three voices -- the first lands on voice 0, which is the kept
  // one, so the count is three and not four.
  check('three keys, three voices', active(pool) === 3, `${active(pool)} active`)

  // The point of a collapse: the shared effect tail runs once, not per voice.
  check('Voice Sum reads the wide side', poolOf(e, 'vsum') === pool)
  check('...and hands on one voice',
    poolOf(e, 'dly') === e.ctx.mono && poolOf(e, 'out') === e.ctx.mono)
  check('...where exactly one voice runs', active(e.ctx.mono) === 1,
    `${active(e.ctx.mono)} active`)

  // Releasing has to let go -- but not before the envelope's release has run,
  // which it holds itself by marking the voice live.
  e.noteOff(60); e.noteOff(64); e.noteOff(67)
  e.run(40)
  check('...but not before the release has run',
    1 < active(pool), `${active(pool)} active`)

  e.run(120)   // past the 0.2s release and the 50ms grace
  check('released keys give their voices back, leaving the kept one',
    active(pool) === 1, `${active(pool)} active`)
}


// What a mono branch contributes cannot follow what is held on another one.
// The mixer runs the keyboard's voices, so the mono side reached them by
// broadcast -- an identical copy in each -- and the Audio Out summing them
// multiplied it: two keys on a played part made a free-running pattern 6 dB
// louder, three 9.5 dB.  The graph's envelope sustains at zero, so past its
// decay the only thing left in the mix is the mono branch.
{
  const alone = await load(shaped(mixed(), 'mix'))
  const keys  = await load(shaped(mixed(), 'mix'))

  alone.run(40)
  keys.run(5)
  keys.noteOn(60); keys.noteOn(64)
  keys.run(35)

  const a = summarize(alone.run(40)).rms[0]
  const b = summarize(keys.run(40)).rms[0]

  check('a mono branch is added once, not once per key',
    Math.abs(b - a) < 1e-3 * a, `${a.toFixed(4)} vs ${b.toFixed(4)}`)
  check('...and it is the mixer that runs those voices',
    1 < width(keys, 'mix'), `${width(keys, 'mix')} wide`)
}


// The channel decides what a MIDI In ACCEPTS, and nothing else.  Matching
// a note-off against it too left every note held across a channel change gated
// for ever: the off arrives on the channel the note started on, so it was
// filtered out, and the voice never reached its release.
{
  const g = poly()
  g.components.midi.data = {channel: 1}              // wire channel 0

  const e = await load(g)
  const pool = poolOf(e, 'midi')

  e.run(2)
  e.noteOn(60)
  e.run(4)
  check('a note on the listened channel is taken', holds(pool, 60))

  e.edit('midi', [['set', ['data', 'channel'], 2]])  // wire channel 1
  e.run(2)
  e.noteOn(64)
  e.run(2)
  check('...and one on the channel it has left is not', !holds(pool, 64))

  e.noteOff(60)
  e.run(1)
  check('...but the note it is already holding still ends', !held(pool),
    `${held(pool)} held`)

  // The gate is what a stranded note leaves open, so the symptom is a patch
  // that never stops sounding.  `active` cannot see it: the stuck voice is the
  // kept one, which reads active whatever its state.  Measured PAST the release
  // and the delay's tail -- a window starting at the note-off is mostly the
  // release either way, which is no test at all.
  e.run(120)
  const tail = summarize(e.run(40)).rms[0]
  check('...so the patch goes quiet rather than sounding for ever',
    tail < 1e-6, tail.toExponential(2))
}


// Omni hears every channel, so the same note from two devices is two notes.
// Keyed by number alone, one of them blocked the other.
{
  const e = await load(poly())                        // channel 0 = omni
  e.run(2)
  e.noteOn(60, 0.8, 0)
  e.noteOn(60, 0.8, 3)
  e.run(4)

  const pool = poolOf(e, 'midi')
  check('omni takes one note from two channels twice', held(pool) === 2,
    `${held(pool)} held`)

  e.noteOff(60, 3)
  e.run(1)
  check('...and each ends on its own channel', held(pool) === 1,
    `${held(pool)} held`)
}


// A note source has to keep its voices to itself.  Two independent patches in
// one project must not multiply each other.
{
  const graph = poly()
  Object.assign(graph.components, {
    hz2:  {type: 'FreqKnob', x: 0, y: 20, inputs: {freq: {value: 110}}},
    ph2:  {type: 'PhaseGen', x: 2, y: 20},
    ws2:  {type: 'Waveshaper', x: 4, y: 20, inputs: {mode: {value: 'sine'}}},
    out2: {type: 'AudioOut', x: 8, y: 20},
  })
  graph.connections.push(
    {srcID: 'hz2', srcPort: 'freq', dstID: 'ph2', dstPort: 'note'},
    {srcID: 'ph2', srcPort: 'phase', dstID: 'ws2', dstPort: 'phase'},
    {srcID: 'ws2', srcPort: 'signal', dstID: 'out2', dstPort: 'audio'})

  const e = await load(graph)
  check('an unrelated patch alongside a MIDI one stays mono',
    poolOf(e, 'ph2') === e.ctx.mono && poolOf(e, 'out2') === e.ctx.mono)
}

// A voice-divergent source joins a domain it feeds -- and nothing else does.
//
// This is the dim-wav-org failure: a Random LFO modulating a per-voice Gain Pan
// ran mono, so every voice got the same "random" value broadcast.  A plain LFO
// in the same place must NOT be promoted: it renders the same value in every
// voice, so N copies of it would cost N times as much for an identical result.
const con = (srcID, srcPort, dstID, dstPort) =>
  ({srcID, srcPort, dstID, dstPort})

// MIDI -> osc -> gain pan -> sum -> out, with a modulator on the pan's gain.
// `mod` builds whatever drives it; `tail` is where its output goes.
const modulated = (mod, tail = 'gp') => ({
  components: {
    midi: {type: 'MIDIIn', x: 0, y: 0},
    ph:   {type: 'PhaseGen', x: 4, y: 0},
    ws:   {type: 'Waveshaper', x: 8, y: 0, inputs: {mode: {value: 'saw'}}},
    gp:   {type: 'MixPan', x: 12, y: 0},
    vsum: {type: 'VoiceSum', x: 16, y: 0},
    dly:  {type: 'Delay', x: 20, y: 0},
    out:  {type: 'AudioOut', x: 24, y: 0},
    ...mod.components,
  },
  connections: [
    con('midi', 'note', 'ph', 'note'),
    con('ph', 'phase', 'ws', 'phase'),
    con('ws', 'signal', 'gp', 'audio0'),
    con('gp', 'audio', 'vsum', 'audio'),
    con('vsum', 'audio', 'dly', 'audio'),
    con('dly', 'audio', 'out', 'audio'),
    ...mod.connections,
    con(mod.out, 'signal', tail, tail == 'gp' ? 'gain0' : 'delayL'),
  ],
})

// The library Random LFO: a clock, a random walk, and a sample & hold
const randomLFO = (sfx = '') => ({
  out: 'sh' + sfx,
  components: {
    ['sp' + sfx]: {type: 'SyncPhase', x: 0, y: 8},
    ['rw' + sfx]: {type: 'RandomWalk', x: 4, y: 8},
    ['sh' + sfx]: {type: 'SampleHold', x: 8, y: 8},
  },
  connections: [
    con('sp' + sfx, 'gate', 'rw' + sfx, 'gate'),
    con('sp' + sfx, 'gate', 'sh' + sfx, 'gate'),
    con('rw' + sfx, 'signal', 'sh' + sfx, 'signal'),
  ],
})

// A plain LFO: same shape, nothing random in it
const plainLFO = {
  out: 'lws',
  components: {
    lhz: {type: 'LowFreqKnob', x: 0, y: 8, inputs: {freq: {value: 3}}},
    lph: {type: 'PhaseGen', x: 4, y: 8},
    lws: {type: 'Waveshaper', x: 8, y: 8, inputs: {mode: {value: 'sine'}}},
  },
  connections: [
    con('lhz', 'freq', 'lph', 'note'),
    con('lph', 'phase', 'lws', 'phase'),
  ],
}

{
  const e = await load(modulated(randomLFO()))

  check('random source takes the width of what it feeds',
    poolOf(e, 'rw') === poolOf(e, 'midi'))
  check('...taking the chain between them with it',
    poolOf(e, 'sh') === poolOf(e, 'midi'))

  // The clock is UPSTREAM of the divergence and emits the same edge for every
  // voice, so promoting it would be N copies of one answer.
  check('...but not its clock, which is upstream',
    poolOf(e, 'sp') === e.ctx.mono)
  check('...and the tail past the collapse stays mono',
    poolOf(e, 'dly') === e.ctx.mono && poolOf(e, 'out') === e.ctx.mono)
}

{
  const e = await load(modulated(plainLFO))
  check('a plain LFO in the same place is NOT promoted',
    poolOf(e, 'lws') === e.ctx.mono && poolOf(e, 'lph') === e.ctx.mono)
}

// Reaching only a mono target is no reason to go poly.  dim-wav-org has two
// Random LFOs: one on the per-voice Gain Pan, one on the Delay past the sum.
{
  const e = await load(modulated(randomLFO(), 'dly'))
  check('a random source feeding only mono stays mono',
    poolOf(e, 'rw') === e.ctx.mono && poolOf(e, 'sh') === e.ctx.mono)
}

// The opt-out: one shared wobble over the whole chord
{
  const g = modulated(randomLFO())
  g.components.rw.shared = true
  const e = await load(g)
  check('`shared` pins a random source mono', poolOf(e, 'rw') === e.ctx.mono)
  check('...and the chain it fed stays mono too',
    poolOf(e, 'sh') === e.ctx.mono)
}

// Two sources is a max, not a conflict.  This used to pin the Random LFO mono
// and warn: one instance could not hold per-voice state for two POOLS.  A width
// is just a number, so it takes the larger and both sides read what they have.
{
  const g = modulated(randomLFO())
  g.components.pr  = {type: 'PianoRoll', x: 0, y: 16}
  g.components.gp2 = {type: 'MixPan', x: 12, y: 16}
  g.components.out2 = {type: 'AudioOut', x: 24, y: 16}
  g.connections.push(
    con('pr', 'note', 'gp2', 'audio0'),
    con('gp2', 'audio', 'out2', 'audio'),
    con('sh', 'signal', 'gp2', 'gain0'))

  const warns = []
  const e = await load(g, warns)

  check('a random source reaching two sources takes the max',
    width(e, 'rw') === Math.max(width(e, 'midi'), width(e, 'pr')),
    `${width(e, 'midi')}/${width(e, 'pr')} -> ${width(e, 'rw')}`)
  check('...in voices of its own, belonging to neither',
    poolOf(e, 'rw') !== poolOf(e, 'midi') && poolOf(e, 'rw') !== poolOf(e, 'pr'))
  check('...and there is nothing left to warn about', !warns.length,
    `${warns.length} warning(s)`)
}

// Voice stacking: a domain that is N voices wide per voice of its parent.
//
// The stack goes where the voice BEGINS -- between the note and the oscillator
// -- so the oscillators are per stack voice and a Spread can detune them.
// Stacking after the oscillator would only make identical copies.
// The keyboard's polyphony is stated rather than left to the class default:
// what a stack multiplies to is measured here, and the cap it runs into is 4 x
// 16 exactly, so a default that moves must not move these.
const stacked = (n, mode = 'all', extra = {}) => ({
  components: {
    midi: {type: 'MIDIIn', x: 0, y: 0, inputs: {voices: {value: 4}}},
    stk:  {type: 'VoiceStack', x: 4, y: 0, inputs: {stack: {value: n}}},
    ph:   {type: 'PhaseGen', x: 8, y: 0},
    ws:   {type: 'Waveshaper', x: 12, y: 0, inputs: {mode: {value: 'saw'}}},
    flt:  {type: 'FilterSVF', x: 16, y: 0, inputs: {freq: {value: 3000}}},
    vsum: {type: 'VoiceSum', x: 20, y: 0, inputs: {mode: {value: mode}}},
    dly:  {type: 'Delay', x: 24, y: 0},
    out:  {type: 'AudioOut', x: 28, y: 0},
    ...extra.components,
  },
  connections: [
    con('midi', 'note', 'stk', 'signal'),
    con('stk', 'signal', 'ph', 'note'),
    con('ph', 'phase', 'ws', 'phase'),
    con('ws', 'signal', 'flt', 'audio'),
    con('flt', 'audio', 'vsum', 'audio'),
    con('vsum', 'audio', 'dly', 'audio'),
    con('dly', 'audio', 'out', 'audio'),
    ...(extra.connections ?? []),
  ],
})

{
  const e = await load(stacked(4))
  const midi = width(e, 'midi')

  check('a stack multiplies its parent`s width',
    width(e, 'flt') === midi * 4, `${midi} -> ${width(e, 'flt')}`)
  check('...and the stack itself joins the wider domain',
    width(e, 'stk') === midi * 4)
  check('...while what precedes it does not', width(e, 'midi') === midi)

  // Sizing follows the domain, which is the whole point of doing it here
  check('components allocate for the domain they are in',
    e.graph.components.get('flt').width === midi * 4)
  check('...and the mono tail allocates for one',
    e.graph.components.get('dly').width === 1,
    `${e.graph.components.get('dly').width}`)

  check('`all` collapses past the stack to mono',
    width(e, 'dly') === 1 && width(e, 'out') === 1)
}

// `stack` mode gives back the level above, not mono: two notes into a stack of
// 8 is 16 voices, and summing the stack returns 2.
{
  const e = await load(shaped(stacked(8, 'stack'), 'dly'))
  const midi = width(e, 'midi')

  check('stack mode narrows by one level, not to mono',
    width(e, 'dly') === midi, `${width(e, 'flt')} -> ${width(e, 'dly')}`)
  check('...which is the parent domain itself',
    e.graph.components.get('dly').pool === e.graph.components.get('midi').pool)
}

// A single stack cannot exceed the cap -- its own maximum of 16 is 64 voices at
// 4 notes, which is the cap exactly.  Chaining is what the cap is for, and it
// is refused and reported, never clamped.
{
  const e = await load(stacked(16))
  check('the stack maximum is reachable', width(e, 'flt') === 16 * 8,
    `${width(e, 'flt')} slots`)
}

{
  const warns = []
  const e = await load(stacked(8, 'all', {
    components: {stk2: {type: 'VoiceStack', x: 18, y: 0,
      inputs: {stack: {value: 8}}}},
    // One port either way now: it takes the type of what feeds it
    connections: [con('flt', 'audio', 'stk2', 'signal'),
      con('stk2', 'signal', 'vsum', 'audio')],
  }), warns)

  // A stack declares a width against the notes rather than multiplying what
  // reaches it, so a second one asking for the same width is already satisfied.
  // This used to widen to 8 x 8 and be refused by the cap, which is why the
  // check below is that nothing is said: there is no cap here to reach.
  check('a second stack does not widen what the first made',
    width(e, 'stk2') === width(e, 'flt'), `${width(e, 'stk2')}`)
  check('...and says nothing, no cap being involved', !warns.length,
    warns[0] ? `"${warns[0].slice(0, 40)}..."` : '')
}


// Switched off, neither shapes a domain.  `collapse` and `voiceStack` used to be
// read straight off the config, so a deactivated Voice Sum still handed mono to
// everything after it -- and mono reads voice 0, so a chord came out as its
// first note alone.  Nothing but the flag moves here: it has to take effect on
// the toggle, which is why the graph is loaded enabled and switched after.
{
  const e = await load(shaped(poly(), 'dly'))
  const midi = poolOf(e, 'midi')

  disable(e, 'vsum')
  check('a disabled Voice Sum stops narrowing',
    poolOf(e, 'dly') === midi && poolOf(e, 'out') === midi)

  disable(e, 'vsum', false)
  check('...and starts again when it comes back',
    poolOf(e, 'dly') === e.ctx.mono && poolOf(e, 'out') === e.ctx.mono)
}

// ...and the voices really do arrive: three keys through a disabled Voice Sum
// is three notes, not one.  The Audio Out is what sums them, as it does for any
// poly branch that reaches it.
{
  const chord = async disabled => {
    const e = await load(poly())
    if (disabled) disable(e, 'vsum')
    e.run(5)
    e.noteOn(60); e.noteOn(64); e.noteOn(67)
    return summarize(e.run(40)).rms[0]
  }

  const one = async () => {
    const e = await load(poly())
    disable(e, 'vsum')
    e.run(5)
    e.noteOn(60)
    return summarize(e.run(40)).rms[0]
  }

  const [off, on, solo] = [await chord(true), await chord(false), await one()]

  // The bug's signature exactly: three keys measuring what one key measures
  check('three keys through a disabled Voice Sum are three notes',
    solo * 1.5 < off, `${off.toFixed(4)} vs ${solo.toFixed(4)} for one key`)

  // And no effect means NO effect: the Audio Out sums the voices itself, so a
  // unity Voice Sum in `all` mode only moves where that sum happens.  What the
  // fault did to the level was drop two notes, not change the gain.
  check('...at the level the enabled one gives', Math.abs(on - off) < 1e-6,
    `${on.toFixed(6)} summed vs ${off.toFixed(6)} passed through`)
}

// The same for a stack: switched off it must not multiply.  Its bypass carries
// the input straight through, so what follows stays as wide as the notes.
{
  const e = await load(stacked(4))
  const midi = width(e, 'midi')

  disable(e, 'stk')
  check('a disabled Voice Stack stops multiplying',
    width(e, 'ph') === midi, `${width(e, 'ph')} vs ${midi}`)

  disable(e, 'stk', false)
  check('...and multiplies again when it comes back',
    width(e, 'ph') === midi * 4, `${width(e, 'ph')}`)
}


// A free-running component wired INTO a stack is pulled forward into the domain
// the stack makes -- that pull is the feature, it is how a second Random LFO
// gets the right width without a stack of its own -- and its width then arrives
// back at the stack as the stack's own input.  Widening THAT squared the patch:
// one Voice Stack at 8 ran 64 voices, while the same patch at 16 ran 16 because
// the second widening was refused for passing the cap, so the lower setting
// cost four times the higher one.
//
// Every setting, because the old fault was invisible at exactly the ones that
// happened to be refused.
{
  // The stack is fed by the free runner and nothing else, which is the shape
  // that showed it: no note source, so the width IS the stack setting
  const cycle = n => ({
    components: {
      rnd:  {type: 'RandomWalk', x: 0, y: 0},
      stk:  {type: 'VoiceStack', x: 4, y: 0, inputs: {stack: {value: n}}},
      ph:   {type: 'PhaseGen', x: 8, y: 0},
      ws:   {type: 'Waveshaper', x: 12, y: 0, inputs: {mode: {value: 'saw'}}},
      vsum: {type: 'VoiceSum', x: 20, y: 0, inputs: {mode: {value: 'all'}}},
      out:  {type: 'AudioOut', x: 28, y: 0},
    },
    connections: [
      con('rnd', 'signal', 'stk', 'signal'),
      con('stk', 'signal', 'ph', 'note'),
      con('ph', 'phase', 'ws', 'phase'),
      con('ws', 'signal', 'vsum', 'audio'),
      con('vsum', 'audio', 'out', 'audio'),
    ],
  })

  const bad = []

  for (const n of [2, 3, 4, 6, 8, 16]) {
    const e   = await load(cycle(n))
    const got = width(e, 'ph')

    if (got != n) bad.push(`stack ${n} gave ${got}`)
  }

  check('a free runner into a stack does not stack it twice',
    !bad.length, bad.length ? bad.join(', ') : 'exact at 2, 3, 4, 6, 8 and 16')
}

// Voice Spread is what makes the copies differ
{
  const e = await load(stacked(4, 'all', {
    components: {spr: {type: 'VoiceSpread', x: 12, y: 8}},
    connections: [con('spr', 'signal', 'flt', 'freq')],
  }))

  check('Voice Spread joins the stacked domain',
    width(e, 'spr') === width(e, 'flt'))

  e.noteOn(60)
  e.run(4)

  // -1..1 across the stack of 4, repeating for each parent voice
  const out = e.graph.components.get('spr').outputs.signal
  const got = [0, 1, 2, 3].map(v => +out[v][0].toFixed(4))
  check('...and spreads its mode across it',
    JSON.stringify(got) === JSON.stringify([-1, -0.3333, 0.3333, 1]),
    got.join(' '))
}

// A mode is a formula over however many voices there turn out to be, so the
// values follow the stack rather than a stored array; free mode is the one that
// keeps values of its own, and keeps the ones past the voices too.
{
  const spread = async (n, data) => {
    const e = await load(stacked(n, 'all', {
      components: {spr: {type: 'VoiceSpread', x: 12, y: 8, data}},
      connections: [con('spr', 'signal', 'flt', 'freq')],
    }))

    e.noteOn(60)
    e.run(4)
    const out = e.graph.components.get('spr').outputs.signal
    return [...Array(n)].map((_, v) => +out[v][0].toFixed(4))
  }

  const uni = await spread(4, {mode: 'even', bipolar: false})
  check('unipolar runs 0..1', JSON.stringify(uni) ===
    JSON.stringify([0, 0.3333, 0.6667, 1]), uni.join(' '))

  const har = await spread(4, {mode: 'harmonic', bipolar: false})
  check('a series mode is 1, 1/2, 1/3 ...', JSON.stringify(har) ===
    JSON.stringify([1, 0.5, 0.3333, 0.25]), har.join(' '))

  // The same mode, a wider stack: nothing stored, so it simply re-spreads
  const wide = await spread(8, {mode: 'even', bipolar: false})
  check('...and a wider stack re-spreads without an edit',
    wide.length === 8 && wide[7] === 1 && +wide[1].toFixed(4) === 0.1429,
    wide.join(' '))

  // Free mode: values past the voice count are carried but not reached
  const free = await spread(4,
    {mode: 'free', bipolar: true, values: [-1, 0, 0.5, 1, 0.75, 0.25]})
  check('free mode plays back what was drawn', JSON.stringify(free) ===
    JSON.stringify([-1, 0, 0.5, 1]), free.join(' '))
}

// Structure is not enough -- a stack has to make a different sound.  Detune the
// copies through the Spread and the result must differ from the same stack
// without one, which would be N identical voices and nothing but level.
{
  // Per-voice filter cutoff: `mod` has to be dialled in, or an unmodulated port
  // just clamps the raw signal into its range and every voice lands on the min.
  const detune = {
    components: {
      spr: {type: 'VoiceSpread', x: 12, y: 8},   // -1..1 across the stack
      flt: {type: 'FilterSVF', x: 16, y: 0,
        inputs: {freq: {value: 3000, mod: 0.8}}},
    },
    connections: [con('spr', 'signal', 'flt', 'freq')],
  }

  const flat = await load(stacked(4))
  const wide = await load(stacked(4, 'all', detune))

  for (const e of [flat, wide]) {e.run(2); e.noteOn(60)}
  const a = summarize(flat.run(40)), b = summarize(wide.run(40))

  check('a stack makes sound', 0.01 < a.peak[0], a.peak[0].toFixed(4))
  check('...without going NaN', !a.nan && !b.nan)

  // Compare the stack voices against each OTHER, not the sum.  A summed peak
  // barely moves whether the copies are detuned or identical, so it cannot tell
  // the two apart -- the difference is the whole point, so measure it directly.
  const spread = e => {
    const audio = e.graph.components.get('flt').outputs.audio
    let max = 0
    for (let s = 0; s < 128; s++)
      max = Math.max(max, Math.abs(audio[0][0][s] - audio[1][0][s]))
    return max
  }

  check('...4 copies of one note are identical without a Spread',
    spread(flat) === 0, spread(flat).toExponential(2))
  check('...and a Voice Spread makes them differ', 0.1 < spread(wide),
    spread(wide).toFixed(4))
}

// A collapse divides by the sqrt of the stack it folds, so turning a stack up
// does not turn the patch up with it.  Without a Spread the copies are
// identical and sum coherently to N, which leaves exactly sqrt(N) -- the one
// ratio that pins the divisor down.  NOTES are never divided out, so this
// measures one note against itself.
{
  const ratio = async (n, mode, extra) => {
    const e = await load(stacked(n, mode, extra))
    e.noteOn(60)
    e.run(4)

    const one = e.graph.components.get('flt').outputs.audio[0][0]
    const sum = e.graph.components.get('vsum').outputs.audio[0][0]

    let at = 0
    for (let s = 0; s < 128; s++)
      if (Math.abs(one[at]) < Math.abs(one[s])) at = s

    return sum[at] / one[at]
  }

  const chain = {
    components: {stk2: {type: 'VoiceStack', x: 18, y: 0,
      inputs: {stack: {value: 2}}}},
    connections: [con('flt', 'audio', 'stk2', 'signal'),
      con('stk2', 'signal', 'vsum', 'audio')],
  }

  const all4  = await ratio(4, 'all')
  const stk4  = await ratio(4, 'stack')
  const all16 = await ratio(16, 'all')
  const one2  = await ratio(2, 'all')
  const both  = await ratio(2, 'all', chain)   // 2 then 2: no fan-out, still 2

  check('`all` folds a stack at equal power',
    Math.abs(all4 - 2) < 1e-6, all4.toFixed(4))
  check('...as does `stack`', Math.abs(stk4 - 2) < 1e-6, stk4.toFixed(4))
  check('...and the level holds as the stack grows',
    Math.abs(all16 - 4) < 1e-6, all16.toFixed(4))
  // Stacks do not fan out: two of them in series is the width they both ask
  // for, not the product, so the level is a single stack of 2 and not of 4
  check('...and a chain of stacks adds no level',
    Math.abs(both - one2) < 1e-6, `${both.toFixed(4)} vs ${one2.toFixed(4)}`)
}

// The riskiest path: changing a structural value re-analyzes, which resizes and
// rebuilds components while the plan is live.
{
  const e = await load(stacked(4))
  e.noteOn(60)
  const before = summarize(e.run(20))

  e.graph.command('set-value',
    {id: 'stk', port: 'stack', key: 'value', end: 8})

  const after = summarize(e.run(20))

  check('a live stack change is survivable', !after.nan,
    `${after.nan} NaN`)
  check('...it really did re-widen', width(e, 'flt') === width(e, 'midi') * 8,
    `${width(e, 'flt')}`)
  check('...and audio keeps flowing', 0.001 < after.peak[0],
    `${before.peak[0].toFixed(4)} -> ${after.peak[0].toFixed(4)}`)
}

// Patching a DISPLAY must not change the sound.
//
// dim-wav-org-2: a Voice Spread detunes a stack through Math -> Ratio, and the
// same Math feeds a Scope.  Wiring the Scope's gate to the MIDI In put the
// Scope in the MIDI domain, so the Spread suddenly reached two domains, pinned
// mono, and every stack voice collapsed onto one pitch.  Domains on one
// ancestor chain are not a conflict -- see chooseDomain.
{
  const scoped = gate => {
    const g = {
      components: {
        midi: {type: 'MIDIIn', x: 0, y: 0},
        stk:  {type: 'VoiceStack', x: 4, y: 0, inputs: {stack: {value: 4}}},
        // Four distinct multipliers, none of them zero -- a voice at 0 would
        // put the Ratio's numerator there and lose the pitch this measures
        spr:  {type: 'VoiceSpread', x: 4, y: 8,
          data: {mode: 'free', bipolar: false, values: [0.1, 0.4, 0.7, 1]}},
        kon:  {type: 'Constant', x: 0, y: 12, inputs: {value: {value: 10}}},
        math: {type: 'Math', x: 8, y: 8, inputs: {op: {value: 'x'}}},
        rat:  {type: 'Ratio', x: 8, y: 0},
        rnj:  {type: 'NoteJoin', x: 9, y: 2},
        ph:   {type: 'PhaseGen', x: 12, y: 0},
        ws:   {type: 'Waveshaper', x: 16, y: 0,
          inputs: {mode: {value: 'sine'}}},
        scope:{type: 'SignalScope', x: 8, y: 16},
        vsum: {type: 'VoiceSum', x: 24, y: 0},
        out:  {type: 'AudioOut', x: 28, y: 0},
      },
      connections: [
        con('midi', 'note', 'stk', 'signal'),
        con('stk', 'signal', 'rat', 'signal'),
        con('spr', 'signal', 'math', 'x'),
        con('kon', 'value', 'math', 'y'),
        con('math', 'signal', 'rat', 'numer'),
        con('math', 'signal', 'scope', 'signal'),
        con('rat', 'signal', 'rnj', 'freq'),
        con('rnj', 'note', 'ph', 'note'),
        con('ph', 'phase', 'ws', 'phase'),
        con('ws', 'signal', 'vsum', 'audio'),
        con('vsum', 'audio', 'out', 'audio'),
      ],
    }
    if (gate) g.connections.push(con('midi', 'note', 'scope', 'gate'))
    return g
  }

  const pitches = async gate => {
    const e = await load(scoped(gate))
    e.run(2); e.noteOn(60); e.run(20)
    const rat = e.graph.components.get('rat').outputs.signal
    return {e, p: [0, 1, 2, 3].map(v => +rat[v][0].toFixed(1))}
  }

  const plain = await pitches(false)
  const gated = await pitches(true)

  check('a stack really does detune per voice',
    new Set(plain.p).size === 4, plain.p.join(' '))
  check('wiring a display`s gate does not change the sound',
    JSON.stringify(plain.p) === JSON.stringify(gated.p), gated.p.join(' '))

  // The Scope is as wide as the signal it draws -- the stacked side, since that
  // is what Math hands it.  Wiring its gate to the keyboard adds a second, and
  // narrower, input, and `max` means that changes nothing.
  check('...and the display is as wide as what it draws',
    width(gated.e, 'scope') === width(gated.e, 'stk') &&
    width(gated.e, 'spr') === width(gated.e, 'stk'),
    `scope=${width(gated.e, 'scope')} spr=${width(gated.e, 'spr')}`)

  // A second note source used to pin the Spread mono and silence the detune
  const g = scoped(false)
  g.components.pr = {type: 'PianoRoll', x: 0, y: 24}
  g.components.gp = {type: 'MixPan', x: 8, y: 24}
  g.connections.push(con('pr', 'note', 'gp', 'audio0'),
    con('math', 'signal', 'gp', 'gain0'))

  const two = await load(g)
  two.run(2); two.noteOn(60); two.run(20)
  const rat = two.graph.components.get('rat').outputs.signal
  const p   = [0, 1, 2, 3].map(v => +rat[v][0].toFixed(1))
  check('a second note source no longer flattens the detune',
    JSON.stringify(p) === JSON.stringify(plain.p), p.join(' '))
}

// A restarted voice has no past.  The Scope keeps a ring per voice and only
// cleared them on reset, so a re-triggered voice drew the PREVIOUS note's
// window as its own history.  Unwritten columns hold NaN and the plot leaves a
// gap -- zero would draw a flat line, which reads as "the signal was 0".
{
  const e = await load({
    components: {
      midi: {type: 'MIDIIn', x: 0, y: 0},
      kt:   {type: 'KeyTrack', x: 4, y: 0},
      hz:   {type: 'LowFreqKnob', x: 0, y: 8, inputs: {freq: {value: 5}}},
      ph:   {type: 'PhaseGen', x: 4, y: 8},
      ws:   {type: 'Waveshaper', x: 8, y: 8,
        inputs: {mode: {value: 'sine'}}},
      // A short window, so one sweep completes inside the test
      scope: {type: 'SignalScope', x: 12, y: 0,
        inputs: {show: {value: 'all'}, time: {value: 0.1}}},
      // The voice has to END for this to be a test of a RESTARTED voice, and an
      // envelope is the only honest way to end one: the chain is a drone
      // otherwise, so the voice keeps sounding and keeps its slot -- correctly.
      // It used to end because nothing past a Voice Sum could hold a MIDI voice
      // alive, which was an attribution gap rather than a reason.
      env:  {type: 'ADSREnvelope', x: 14, y: 0,
        inputs: {attack: {value: 0.001}, decay: {value: 0.01},
          sustain: {value: 0.8}, release: {value: 0.02}}},
      vsum: {type: 'VoiceSum', x: 16, y: 0},
      out:  {type: 'AudioOut', x: 20, y: 0},
    },
    connections: [
      con('hz', 'freq', 'ph', 'note'),
      con('ph', 'phase', 'ws', 'phase'),
      con('ws', 'signal', 'kt', 'signal'),
      con('midi', 'note', 'kt', 'freq'),
      con('kt', 'signal', 'scope', 'signal'),
      con('kt', 'signal', 'env', 'audio'),
      con('midi', 'note', 'env', 'gate'),
      con('env', 'audio', 'vsum', 'audio'),
      con('vsum', 'audio', 'out', 'audio'),
    ],
  })

  const scope = e.graph.components.get('scope').comp
  // Two entries per column, a min and a max, so the count is of bounds
  const cells = scope.rings[1].length
  const gaps  = vo =>
    scope.rings[vo].reduce((n, x) => n + (isFinite(x) ? 0 : 1), 0)

  e.run(2)
  e.noteOn(60); e.noteOn(64)
  e.run(60)
  check('a sounding voice fills its window', gaps(1) === 0, `${gaps(1)}/${cells}`)

  e.noteOff(64)
  e.run(60)                       // past release and grace: voice 1 goes idle
  e.noteOn(67)                    // ...and is handed to a new note
  e.run(6)

  check('a restarted voice shows no history', cells * 0.75 < gaps(1),
    `${gaps(1)}/${cells}`)

  e.run(60)
  check('...and fills in again over one sweep', gaps(1) === 0,
    `${gaps(1)}/${cells}`)
}

// A Scope's clock is per VOICE.  One shared clock was measured from whichever
// voice sounded last, so every other voice had its samples bucketed onto a grid
// that did not fit its period -- and a Voice Spread on the rate is exactly what
// makes the periods differ.  What came out was an alias of the clock voice's
// window: sharp corners on a sine, and a zigzag where the rate was double.
{
  const e = await load({
    components: {
      midi: {type: 'MIDIIn', x: 0, y: 0},
      stk:  {type: 'VoiceStack', x: 4, y: 0, inputs: {stack: {value: 4}}},
      spr:  {type: 'VoiceSpread', x: 4, y: 8},
      // +/-2 octaves of rate across the stack, so all four periods sit well
      // inside the 4 samples .. 8s a clock can be measured over
      lp:   {type: 'SyncPhase', x: 8, y: 8,
        inputs: {rate: {value: 4, mod: 0.2}, div: {value: '1/4'}}},
      lw:   {type: 'Waveshaper', x: 12, y: 8, inputs: {mode: {value: 'sine'}}},
      sc:   {type: 'SignalScope', x: 16, y: 8, inputs: {cycles: {value: 1}}},
      ph:   {type: 'PhaseGen', x: 8, y: 0},
      ws:   {type: 'Waveshaper', x: 12, y: 0, inputs: {mode: {value: 'sine'}}},
      vsum: {type: 'VoiceSum', x: 20, y: 0},
      out:  {type: 'AudioOut', x: 24, y: 0},
    },
    connections: [
      con('midi', 'note', 'stk', 'signal'),
      con('stk', 'signal', 'ph', 'note'),
      con('ph', 'phase', 'ws', 'phase'),
      con('spr', 'signal', 'lp', 'rate'),
      con('lp', 'phase', 'lw', 'phase'),
      con('lp', 'gate', 'sc', 'gate'),
      con('lw', 'signal', 'sc', 'signal'),
      // The LFO has to reach the audio, or it is in no domain the stack owns
      con('lw', 'signal', 'ph', 'fm'),
      con('ws', 'signal', 'vsum', 'audio'),
      con('vsum', 'audio', 'out', 'audio'),
    ],
  })

  e.run(2); e.noteOn(60)
  e.run(800)          // two cycles of the slowest voice, measured then swept

  const sc    = e.graph.components.get('sc').comp
  const rates = e.graph.components.get('lp').inputs.rate
  const hz    = [0, 1, 2, 3].map(vo => +rates[vo][0].toFixed(2))

  // A symmetric graph proves nothing: the rates have to actually differ
  check('a Spread gives every stack voice its own LFO rate',
    new Set(hz).size === 4, hz.join(' '))

  // One cycle fills the window, so the trace IS a sine of the column -- for
  // every voice, whatever its rate.  A column carries a min and a max; the
  // middle is what the plot reads out (see ui/ScopePlot).
  const err = vo => {
    const ring = sc.rings[vo]
    const n    = ring.length / 2
    let worst  = 0

    for (let i = 0; i < n; i++) {
      const v = (ring[2 * i] + ring[2 * i + 1]) * 0.5
      if (!isFinite(v)) return Infinity
      worst = Math.max(worst,
        Math.abs(v - Math.sin(2 * Math.PI * (i + 0.5) / n)))
    }

    return worst
  }

  const worst = [0, 1, 2, 3].map(err)
  check('...and the Scope draws each one its own cycle',
    Math.max(...worst) < 0.02, worst.map(w => w.toFixed(3)).join(' '))
}

// What the Scope draws in a stacked domain.
//
// `current` used to be stuck on voice 0: it reads ctx.lastVoice, which comes
// from the pool's own note allocation -- a stacked pool allocates nothing, its
// voices are its parent's, so nothing ever moved it.  VoicePool.current follows
// the parent instead.  `stack` is the mode that makes a stack legible.
{
  const stackedScope = async show => {
    const e = await load({
      components: {
        midi: {type: 'MIDIIn', x: 0, y: 0},
        stk:  {type: 'VoiceStack', x: 4, y: 0, inputs: {stack: {value: 4}}},
        rat:  {type: 'Ratio', x: 8, y: 0},
        rnj:  {type: 'NoteJoin', x: 9, y: 2},
        ph:   {type: 'PhaseGen', x: 12, y: 0},
        ws:   {type: 'Waveshaper', x: 16, y: 0,
          inputs: {mode: {value: 'sine'}}},
        scope: {type: 'SignalScope', x: 8, y: 16,
          inputs: {show: {value: show}}},
        vsum: {type: 'VoiceSum', x: 24, y: 0},
        out:  {type: 'AudioOut', x: 28, y: 0},
      },
      connections: [
        con('midi', 'note', 'stk', 'signal'),
        con('stk', 'signal', 'rat', 'signal'),
        con('rat', 'signal', 'rnj', 'freq'),
        con('rnj', 'note', 'ph', 'note'),
        con('ph', 'phase', 'ws', 'phase'),
        con('ws', 'signal', 'scope', 'signal'),
        con('ws', 'signal', 'vsum', 'audio'),
        con('vsum', 'audio', 'out', 'audio'),
      ],
    })

    // Long enough for the ~15Hz state update to fire after each note
    e.run(2); e.noteOn(60); e.run(40)
    e.noteOn(64); e.run(40)

    const sc = e.graph.components.get('scope').comp
    const on = []
    for (let vo = 0; vo < sc.voices; vo++)
      if (sc.out[sc._base(vo)]) on.push(vo)
    return on.join(',')
  }

  check('scope `all`: every voice of both notes',
    await stackedScope('all') === '0,1,2,3,4,5,6,7')

  // The second note takes parent voice 1, whose stack starts at 4
  check('scope `current`: follows the newest note',
    await stackedScope('current') === '4')
  check('scope `stack`: the newest note`s copies, and only those',
    await stackedScope('stack') === '4,5,6,7')
}


// Two MIDI Ins share nothing.  There used to be one global MIDI pool that every
// MIDI In adopted, filtered by one global channel -- so a second one was a
// duplicate of the first, with no way to give it either its own notes or its own
// voice budget.
{
  const g = {
    components: {
      m1: {type: 'MIDIIn', x: 0, y: 0,
        data: {channel: 1}, inputs: {voices: {value: 2}}},
      m2: {type: 'MIDIIn', x: 0, y: 8,
        data: {channel: 2}, inputs: {voices: {value: 3}}},
      p1: {type: 'PhaseGen', x: 4, y: 0},
      w1: {type: 'Waveshaper', x: 8, y: 0, inputs: {mode: {value: 'saw'}}},
      p2: {type: 'PhaseGen', x: 4, y: 8},
      w2: {type: 'Waveshaper', x: 8, y: 8, inputs: {mode: {value: 'saw'}}},
      mix: {type: 'Mixer', x: 12, y: 0},
      shp: {type: 'Shaper', x: 14, y: 0},
      out: {type: 'AudioOut', x: 16, y: 0},
    },
    connections: [
      con('m1', 'note', 'p1', 'note'),
      con('p1', 'phase', 'w1', 'phase'),
      con('m2', 'note', 'p2', 'note'),
      con('p2', 'phase', 'w2', 'phase'),
      con('w1', 'signal', 'mix', 'audio0'),
      con('w2', 'signal', 'mix', 'audio1'),
      con('mix', 'audio', 'shp', 'audio'),
      con('shp', 'audio', 'out', 'audio'),
    ],
  }

  const e = await load(g)

  check('each MIDI In sizes its own voices',
    width(e, 'w1') === 4 && width(e, 'w2') === 6,
    `${width(e, 'w1')} / ${width(e, 'w2')}`)
  check('...and neither runs in the other`s',
    poolOf(e, 'w1') !== poolOf(e, 'w2'))
  check('a mixer is as wide as the widest thing it mixes',
    width(e, 'mix') === 6, `${width(e, 'mix')}`)

  // Channel decides whose notes these are.  Displayed 1-16, sent 0-15, so `1`
  // in the inspector is channel 0 on the wire.
  const held = id => active(poolOf(e, id))
  e.run(2)
  e.graph.onMIDINote({channel: 5, note: 60, velocity: 0.8, on: true})
  e.run(2)
  check('a note on a channel nobody listens to reaches nobody',
    held('m1') === 1 && held('m2') === 1, `${held('m1')} / ${held('m2')}`)

  e.midi(60, 0.8, true)          // wire channel 0, which is m1's `1`
  e.midi(64, 0.8, true)
  e.run(2)
  check('...and one on a listened channel reaches only that keyboard',
    held('m1') === 2 && held('m2') === 1, `${held('m1')} / ${held('m2')}`)

  // The mixer has a voice 4; the 4-voice side does not.  Broadcasting its voice
  // 0 there would put one note`s audio underneath every other note`s.
  const {voiceMap, ABSENT} = await import(WORK + '/engine/VoicePool.js')
  const narrow = voiceMap(poolOf(e, 'w1'), poolOf(e, 'mix'))

  check('a narrower input is absent past its width, not broadcast',
    narrow[3] === 3 && narrow[4] === ABSENT && narrow[5] === ABSENT,
    narrow.join(' '))

  const mono = voiceMap(e.ctx.mono, poolOf(e, 'mix'))
  check('...while a one-voice input does broadcast',
    mono.every(v => v === 0), mono.join(' '))

  // ...except into a port that ADDS it to something else, where the copies
  // would only be summed back together
  const sum = voiceMap(e.ctx.mono, poolOf(e, 'mix'), true)
  check('...but not into one that sums it',
    sum[0] === 0 && [...sum].slice(1).every(v => v === ABSENT), sum.join(' '))
}


// Polyphony is the source's own setting now, not one number for the project.
{
  const e = await load(shaped(poly(), 'flt'))
  check('a keyboard`s polyphony sizes what it reaches',
    width(e, 'flt') === 16, `${width(e, 'flt')}`)

  e.graph.command('set-value',
    {id: 'midi', port: 'voices', key: 'value', end: 16})

  check('...and changing it re-sizes them', width(e, 'flt') === 32,
    `${width(e, 'flt')}`)
  check('...including the per-voice state they allocate',
    e.graph.components.get('flt').width === 32,
    `${e.graph.components.get('flt').width}`)

  e.noteOn(60)
  check('...without breaking the audio', !summarize(e.run(20)).nan)
}


// A Beat Seq has no voice of its own: a pattern is one decision however many
// notes are held.  A wired gate used to drag it -- and every Sampler after it --
// into running once per voice.
{
  const e = await load({
    components: {
      midi: {type: 'MIDIIn', x: 0, y: 0},
      bs:   {type: 'BeatSeq', x: 4, y: 0},
      out:  {type: 'AudioOut', x: 12, y: 0},
    },
    connections: [con('midi', 'note', 'bs', 'gate')],
  })

  check('a Beat Seq stays one voice wide behind a keyboard',
    width(e, 'bs') === 1, `${width(e, 'bs')}`)
}


// Two MIDI Outs used to write the pool's one shared output bundle, so the last
// to run won per voice -- and the pool sent everything on channel 0, having no
// way to know whose voices it was relaying.
{
  const e = await load({
    components: {
      midi: {type: 'MIDIIn', x: 0, y: 0},
      o1:   {type: 'MIDIOut', x: 4, y: 0, inputs: {channel: {value: 3}}},
      o2:   {type: 'MIDIOut', x: 4, y: 4, inputs: {channel: {value: 7}}},
    },
    connections: [
      con('midi', 'note', 'o1', 'note'), con('midi', 'note', 'o1', 'note'),
      con('midi', 'note', 'o2', 'note'), con('midi', 'note', 'o2', 'note'),
    ],
  })

  const sent = []
  e.ctx.onNote = d => sent.push(d)
  e.run(2); e.noteOn(60); e.run(4)

  const on = sent.filter(d => d.on)
  check('two MIDI Outs each send on their own channel',
    on.length === 2 && new Set(on.map(d => d.channel)).size === 2,
    on.map(d => `ch${d.channel}:${d.note}`).join(' '))
  check('...and both report the note the gate carried',
    on.length === 2 && on.every(d => d.note === 60),
    on.map(d => d.note).join(' '))
}


// What the inspector reads.  Buffers go out by id rather than as a total so the
// UI can union them: two Samplers on one sample must count it once, and one
// Sampler must not count its own per-voice views separately from the recording
// behind them -- which is how it came out at 64 MiB holding 32.
{
  const e = await load(stacked(4))
  const {voiceStats} = await import(WORK + '/engine/voiceStats.js')
  const rows = voiceStats(e.graph.components)

  check('a stacked component reports poly x stack',
    rows.flt.poly === 4 && rows.flt.stack === 4 && rows.flt.slots === 32,
    `${rows.flt.poly} x ${rows.flt.stack}, ${rows.flt.slots} slots`)
  check('...and the collapsed tail reports one of each',
    rows.dly.poly === 1 && rows.dly.stack === 1 && rows.dly.slots === 1,
    `${rows.dly.poly} x ${rows.dly.stack}`)

  // Port buffers come out of the arena, so they are computed from the width
  check('port memory follows the width', rows.dly.ports < rows.flt.ports,
    `${rows.dly.ports} vs ${rows.flt.ports} bytes`)

  const state = row => row.bufs.reduce((n, [, b]) => n + b, 0)
  check('a Delay is mostly its delay line, not its ports',
    rows.dly.ports < state(rows.dly),
    `${state(rows.dly)} state / ${rows.dly.ports} ports`)

  // Every component has a row, including the ones with no state of their own
  check('every component is accounted for',
    Object.keys(rows).length === e.graph.components.size,
    `${Object.keys(rows).length}/${e.graph.components.size}`)
}


// When a voice has stopped sounding, measured backwards from the output.
//
// The level at any ONE point cannot answer it.  Loud at a Voice Sum says nothing
// if a mono attenuator past it means none of that is audible; quiet at a mixer
// input says nothing about the sum, and loud at the sum says nothing about the
// voice, because the rest of the mix is in it.  So it is the minimum along the
// path and the maximum across paths -- and the smaller number is the honest one
// in both directions.
{
  const measured = async (gain, extra = {}, cons = []) => {
    const e = await load({
      components: {
        midi: {type: 'MIDIIn', x: 0, y: 0},
        ph:   {type: 'PhaseGen', x: 4, y: 0},
        ws:   {type: 'Waveshaper', x: 8, y: 0, inputs: {mode: {value: 'saw'}}},
        vsum: {type: 'VoiceSum', x: 12, y: 0},
        // Gain is in dB, so 0 is unity and -60 is inaudible
        gp:   {type: 'MixPan', x: 16, y: 0, inputs: {gain0: {value: gain}}},
        out:  {type: 'AudioOut', x: 20, y: 0},
        ...extra,
      },
      connections: [
        con('midi', 'note', 'ph', 'note'),
        con('ph', 'phase', 'ws', 'phase'),
        con('ws', 'signal', 'vsum', 'audio'),
        con('vsum', 'audio', 'gp', 'audio0'),
        con('gp', 'audio', 'out', 'audio'),
        ...cons,
      ],
    })

    const pool = e.graph.components.get('midi').pool
    e.run(2); e.noteOn(60); e.noteOn(64); e.run(20)
    e.noteOff(60); e.noteOff(64); e.run(4)

    const m = [0, 1].map(v => pool.voices[v].measured)
    e.run(300)                     // far past the 50 ms grace
    return {m, active: active(pool)}
  }

  // Every voice of a summed group has to receive what came back for the sum.
  // The forward voice map is many-to-one the other way round, so reading it as
  // written left every voice but the first looking unmeasured past a Voice Sum.
  const audible = await measured(0)
  check('a voice still audible past a collapse is held',
    JSON.stringify(audible.m) === JSON.stringify([1, 1]) && audible.active === 2,
    `measured ${audible.m.join(',')}, ${audible.active} active`)

  // The case the backward pass exists for: loud at the collapse for ever, and
  // nothing audible, because the attenuator past it is mono.
  const muted = await measured(-60)
  check('...and one that nothing audible comes of is not',
    JSON.stringify(muted.m) === JSON.stringify([-1, -1]) && muted.active === 1,
    `measured ${muted.m.join(',')}, ${muted.active} active`)

  // A Meter is not `hold`: reaching one is no path to the output, which is not
  // the same as being silent.  It must neither hold a voice nor kill one.
  const metered = await measured(-60,
    {mtr: {type: 'Meter', x: 16, y: 8}},
    [con('vsum', 'audio', 'mtr', 'audio')])
  check('...and a path that only reaches a Meter counts for nothing',
    metered.active === 1, `${metered.active} active`)
}


// A declaration beats a measurement.  An envelope in its release KNOWS the voice
// is still sounding; downstream silence is a reading that can be transient -- a
// tremolo through zero is below the threshold for ~100 ms.
{
  const e = await load({
    components: {
      midi: {type: 'MIDIIn', x: 0, y: 0},
      ph:   {type: 'PhaseGen', x: 4, y: 0},
      ws:   {type: 'Waveshaper', x: 8, y: 0, inputs: {mode: {value: 'saw'}}},
      env:  {type: 'ADSREnvelope', x: 12, y: 0,
        inputs: {attack: {value: 0.001}, sustain: {value: 0.8},
          release: {value: 1.5}}},
      vsum: {type: 'VoiceSum', x: 16, y: 0},
      // Inaudible, so the only thing that can hold the voice is the envelope
      gp:   {type: 'MixPan', x: 20, y: 0, inputs: {gain0: {value: -60}}},
      out:  {type: 'AudioOut', x: 24, y: 0},
    },
    connections: [
      con('midi', 'note', 'ph', 'note'),
      con('ph', 'phase', 'ws', 'phase'),
      con('ws', 'signal', 'env', 'audio'),
      con('midi', 'note', 'env', 'gate'),
      con('env', 'audio', 'vsum', 'audio'),
      con('vsum', 'audio', 'gp', 'audio0'),
      con('gp', 'audio', 'out', 'audio'),
    ],
  })

  const pool = e.graph.components.get('midi').pool
  e.run(2); e.noteOn(60); e.noteOn(64); e.run(20)
  e.noteOff(60); e.noteOff(64)
  e.run(60)                        // well inside the 1.5 s release

  // Same graph as the muted case above, plus the envelope.  There it died; here
  // it lives, and `measured` is 0 rather than -1 because a voice everything
  // already agrees is held is never measured at all -- which is what keeps the
  // backward pass off the hot path.
  check('an envelope in its release outranks a silent measurement',
    active(pool) === 2 && pool.voices[1].live,
    `${active(pool)} active, live ${pool.voices[1].live}, ` +
    `measured ${pool.voices[1].measured}`)

  e.run(700)                       // past the 1.5 s release
  check('...and lets go once the release has finished',
    active(pool) === 1, `${active(pool)} active`)
}


// A per-voice generator has to have a stream of its OWN.  Both of these ran on
// one shared LCG orbit a step apart, because ctx.nextSeed handed out raw states
// and the components run the same LCG onward from what they are given.
{
  const e = await load({
    components: {
      nz:  {type: 'Noise', x: 0, y: 0, inputs: {type: {value: 'white'}}},
      out: {type: 'AudioOut', x: 4, y: 0},
    },
    connections: [con('nz', 'audio', 'out', 'audio')],
  })

  e.run(4)
  const a = e.graph.components.get('nz').outputs.audio[0]

  // Correlation of the two channels at a one-sample offset either way.  This
  // read 1.0000 at lag -1: the right channel WAS the left delayed by a sample,
  // so "stereo" noise was mono through a comb filter.
  const corr = lag => {
    let sxy = 0, sxx = 0, syy = 0
    for (let i = Math.max(0, -lag); i < 128 - Math.max(0, lag); i++) {
      sxy += a[0][i] * a[1][i + lag]
      sxx += a[0][i] * a[0][i]
      syy += a[1][i + lag] * a[1][i + lag]
    }
    return Math.abs(sxy / Math.sqrt(sxx * syy))
  }

  check('noise channels are not one stream a sample apart',
    corr(-1) < 0.2 && corr(0) < 0.2 && corr(1) < 0.2,
    [-1, 0, 1].map(l => corr(l).toFixed(3)).join(' '))
}

// A random walk is a running sum, so a shared stream shows up as voices that
// wander TOGETHER: two offset partial sums can differ only by the terms that do
// not overlap, which is bounded by twice the step size however long they run.
{
  const g = modulated(randomLFO())
  // A fast clock, so the walk takes about one step per sample below.  At the
  // default rate it barely steps over the run and nothing has diverged yet --
  // which would pass whatever the streams were doing.
  g.components.sp.inputs = {rate: {value: 8}}

  const e = await load(g)
  e.run(2)
  for (const n of [60, 64, 67, 71]) e.noteOn(n)
  e.run(4)

  const rw = e.graph.components.get('rw').comp
  let total = 0

  for (let k = 0; k < 40; k++) {
    e.run(30)
    const col = [0, 1, 2, 3].map(v => rw.value[v])
    total += Math.max(...col) - Math.min(...col)
  }

  // Measured 0.63 of the 2.0 range while the stream was shared, against 1.16
  // for independent walks.  Halfway between is margin enough to catch a
  // regression without pinning whatever exact numbers a PRNG happens to give.
  const spread = total / 40
  check('random walks spread across voices rather than drifting together',
    0.9 < spread, `${spread.toFixed(3)} of 2.0`)
}


// What a port the UI is watching publishes.  Voice 0 used to be the whole of
// it, which is why the filter response and a modulated knob could only ever
// show one note however many were sounding.  Now it is one value per voice,
// with the newest named in the header (see BufferEngine._pub).
{
  const {default: MsgType} = await import(join(WORK, 'engine/MsgType.js'))

  const e = await load({
    components: {
      midi: {type: 'MIDIIn', x: 0, y: 0},
      ns:   {type: 'NoteSplit', x: 2, y: 4},
      ph:   {type: 'PhaseGen', x: 4, y: 0},
      ws:   {type: 'Waveshaper', x: 8, y: 0, inputs: {mode: {value: 'saw'}}},
      flt:  {type: 'FilterSVF', x: 12, y: 0},
      // Without one nothing ever stops sounding, so no voice would go idle
      env:  {type: 'ADSREnvelope', x: 16, y: 0,
        inputs: {attack: {value: 0.001}, release: {value: 0.05}}},
      vsum: {type: 'VoiceSum', x: 20, y: 0},
      out:  {type: 'AudioOut', x: 24, y: 0},
    },
    connections: [
      con('midi', 'note', 'ph', 'note'),
      con('midi', 'note', 'ns', 'note'),
      // A cutoff per voice, at its own pitch.  A filter's `freq` is a cutoff
      // and says nothing about notes, so the lane is taken deliberately
      con('ns', 'freq', 'flt', 'freq'),
      con('ph', 'phase', 'ws', 'phase'),
      con('ws', 'signal', 'flt', 'audio'),
      con('flt', 'audio', 'env', 'audio'),
      con('midi', 'note', 'env', 'gate'),
      con('env', 'audio', 'vsum', 'audio'),
      con('vsum', 'audio', 'out', 'audio'),
    ],
  })

  const cfg = e.graph.components.get('flt').config.inputs.freq
  let last  = null

  // The buffer is reused block to block, so what is captured has to be a copy
  e.ctx.update = (index, data) => {
    if (index == cfg._index) last = new Float32Array(data.slice().buffer)
  }

  e.msgIdx.get(cfg._index)({type: MsgType.SUB})

  e.run(2)
  e.noteOn(60)
  e.noteOn(64)
  e.run(60)                       // long enough for the ~15Hz update to fire

  const pool = poolOf(e, 'flt')
  const cur  = pool.voices.findIndex(v => v.note[0] == 64)
  const on   = last ? [...last.slice(1)].filter(isFinite).length : 0

  check('a subscribed port publishes one value per voice',
    last?.length === pool.voices.length + 1, `${last?.length} entries`)
  check('...one per sounding voice, and NaN for the rest', on === 2,
    `${on} of ${pool.voices.length}`)
  check('...carrying what each voice actually filters at',
    Math.abs(last[1] - 261.6) < 1 && Math.abs(last[2] - 329.6) < 1,
    `${last[1].toFixed(1)} ${last[2].toFixed(1)} Hz`)
  check('...and names the newest voice', (last[0] | 0) === cur,
    `${last[0] | 0} vs ${cur}`)

  e.noteOff(60)
  e.noteOff(64)
  e.run(90)                       // past release and grace

  // Voice 0 is the pool's `keep` voice and never goes idle, which is what
  // leaves a view something to draw when nothing is playing
  check('...and a voice that has stopped drops out of it',
    isFinite(last[1]) && !isFinite(last[2]), [...last.slice(1)].join())
}


// A curve per voice, for the displays a component computes rather than samples
// (see VoicePlot).  Same story as the port above: the shaper plots used to draw
// voice 0's curve and call it the patch's.
{
  // Velocity drives the pulse width, so the two notes shape differently
  const e = await load({
    components: {
      midi: {type: 'MIDIIn', x: 0, y: 0},
      ph:   {type: 'PhaseGen', x: 4, y: 0},
      ws:   {type: 'Waveshaper', x: 8, y: 0, inputs: {mode: {value: 'square'},
        pw: {value: 0.5, mod: 0.4}}},
      vsum: {type: 'VoiceSum', x: 12, y: 0},
      out:  {type: 'AudioOut', x: 16, y: 0},
    },
    connections: [
      con('midi', 'note', 'ph', 'note'),
      con('ph', 'phase', 'ws', 'phase'),
      con('midi', 'note', 'ws', 'pw'),
      con('ws', 'signal', 'vsum', 'audio'),
      con('vsum', 'audio', 'out', 'audio'),
    ],
  })

  const cfg = e.graph.components.get('ws').config.state.wave
  let last  = null
  let msgs  = 0

  e.ctx.update = (index, data) => {
    if (index != cfg._index) return
    last = new Float32Array(data.slice().buffer)
    msgs++
  }

  e.run(2)
  e.noteOn(60, 0.3)
  e.noteOn(64, 0.9)
  e.run(60)

  const points = last[2] | 0
  const stride = points + 1
  const pool   = poolOf(e, 'ws')

  // Where the square goes high is the pulse width the voice was drawn with
  const width = vo => {
    const base = 3 + vo * stride + 1
    for (let i = 0; i < points; i++) if (0 < last[base + i]) return i / points
    return -1
  }

  check('a computed display carries a curve per voice',
    isNaN(last[0]) && last.length === 3 + pool.voices.length * stride,
    `${points} points x ${pool.voices.length}`)
  check('...naming the newest voice, and which are sounding',
    (last[1] | 0) === 1 && last[3] === 1 && last[3 + stride] === 1 &&
    last[3 + 2 * stride] === 0, `current ${last[1]}`)
  check('...each shaped by what that voice modulated',
    Math.abs(width(0) - 0.62) < 0.02 && Math.abs(width(1) - 0.85) < 0.02,
    `pw ${width(0).toFixed(2)} ${width(1).toFixed(2)}`)

  // The whole point of rendering per voice only when it moves
  const was = msgs
  e.run(120)
  check('...and says nothing while nothing moves', msgs === was,
    `${msgs - was} sent`)
}


// A display that has to work on a LINKED compound's face -- where there is no
// inner component to subscribe a port on -- sends its per-voice values as state
// instead.  The library Wavetable Osc is exactly that, which is why the index
// the front panel draws goes out this way (see Wavetable.update).
{
  const e = await load({
    components: {
      midi: {type: 'MIDIIn', x: 0, y: 0},
      ph:   {type: 'PhaseGen', x: 4, y: 0},
      wt:   {type: 'Wavetable', x: 8, y: 0},
      vsum: {type: 'VoiceSum', x: 12, y: 0},
      out:  {type: 'AudioOut', x: 16, y: 0},
    },
    connections: [
      con('midi', 'note', 'ph', 'note'),
      con('ph', 'phase', 'wt', 'phase'),
      con('midi', 'note', 'wt', 'index'),   // each note reads its own frame
      con('wt', 'signal', 'vsum', 'audio'),
      con('vsum', 'audio', 'out', 'audio'),
    ],
  })

  const cfg = e.graph.components.get('wt').config.state.wave
  let last  = null
  let msgs  = 0

  e.ctx.update = (index, data) => {
    if (index != cfg._index) return
    last = new Float32Array(data.slice().buffer)
    msgs++
  }

  e.run(2)
  e.noteOn(60, 0.25)
  e.noteOn(64, 0.85)
  e.run(60)

  // ...and its bank with it, -1 being whichever is on show (see WaveTable.wavePos)
  const {posBank, posIndex} = await import(join(WORK, 'algo/WaveTable.js'))
  check('a wavetable reports the frame each voice is on',
    Math.abs(posIndex(last[1]) - 0.25) < 0.01 &&
    Math.abs(posIndex(last[2]) - 0.85) < 0.01 && isNaN(last[3]) &&
    posBank(last[1]) == -1, [...last.slice(0, 4)].join())
  check('...and which of them sounded last', (last[0] | 0) === 1,
    `voice ${last[0] | 0}`)

  // NaN never equals itself: an idle voice looked changed for ever, and this
  // is what would have sent a message every tick for a patch sitting still
  const was = msgs
  e.run(150)
  check('...only while something moves', msgs === was, `${msgs - was} sent`)
}


// The same channel from a component that derives its number rather than
// reading it: every voice runs the curve on its own gate, at its own rate, so
// the progress line used to be whichever voice happened to be lowest.
{
  const e = await load({
    components: {
      midi: {type: 'MIDIIn', x: 0, y: 0},
      cv:   {type: 'Curve', x: 4, y: 0, inputs: {play: {value: 'loop'},
        timebase: {value: 'Hz'}, rate: {value: 1, mod: 0.5}}},
      ph:   {type: 'PhaseGen', x: 4, y: 8},
      ws:   {type: 'Waveshaper', x: 8, y: 8, inputs: {mode: {value: 'saw'}}},
      gp:   {type: 'MixPan', x: 12, y: 0},
      vsum: {type: 'VoiceSum', x: 16, y: 0},
      out:  {type: 'AudioOut', x: 20, y: 0},
    },
    connections: [
      con('midi', 'note', 'cv', 'gate'),
      con('midi', 'note', 'cv', 'rate'),      // each note runs at its own rate
      con('midi', 'note', 'ph', 'note'),
      con('ph', 'phase', 'ws', 'phase'),
      con('ws', 'signal', 'gp', 'audio0'),
      con('cv', 'env', 'gp', 'gain0'),
      con('gp', 'audio', 'vsum', 'audio'),
      con('vsum', 'audio', 'out', 'audio'),
    ],
  })

  const cfg = e.graph.components.get('cv').config.state.curve
  let last  = null

  e.ctx.update = (index, data) => {
    if (index == cfg._index) last = new Float32Array(data.slice().buffer)
  }

  e.run(2)
  e.noteOn(60, 0.3)
  e.run(20)
  e.noteOn(64, 0.9)
  e.run(40)

  check('a curve reports where each voice`s head is',
    isFinite(last[1]) && isFinite(last[2]) && last[1] !== last[2] &&
    isNaN(last[3]), [...last.slice(0, 4)].map(v => v.toFixed(3)).join())
  check('...and which of them sounded last', (last[0] | 0) === 1,
    `voice ${last[0] | 0}`)
}


// A note reader can land where there is no note: two sources meeting makes a
// VoiceSet, whose voices carry no note bundle at all.  Key Track used to fall
// back to the voice record's note when `freq` was unwired, and threw off the
// audio thread here.  The fallback is gone -- the port is wired like any other
// -- so an unwired `freq` rests at 0 and this is a pass-through by the same
// rule that governs a note of 0.
{
  const e = await load({
    components: {
      mA:  {type: 'MIDIIn', x: 0, y: 0,
        inputs: {voices: {value: 4}, channel: {value: 1}}},
      mB:  {type: 'MIDIIn', x: 0, y: 4,
        inputs: {voices: {value: 2}, channel: {value: 2}}},
      pA:  {type: 'PhaseGen', x: 4, y: 0},
      pB:  {type: 'PhaseGen', x: 4, y: 4},
      wA:  {type: 'Waveshaper', x: 8, y: 0, inputs: {mode: {value: 'saw'}}},
      wB:  {type: 'Waveshaper', x: 8, y: 4, inputs: {mode: {value: 'saw'}}},
      mix: {type: 'Mixer', x: 12, y: 0},
      kt:  {type: 'KeyTrack', x: 16, y: 0},
      vs:  {type: 'VoiceSum', x: 20, y: 0},
      out: {type: 'AudioOut', x: 24, y: 0},
    },
    connections: [
      con('mA', 'note', 'pA', 'note'), con('pA', 'phase', 'wA', 'phase'),
      con('mB', 'note', 'pB', 'note'), con('pB', 'phase', 'wB', 'phase'),
      con('wA', 'signal', 'mix', 'audio0'),
      con('wB', 'signal', 'mix', 'audio1'),
      con('mix', 'audio', 'kt', 'signal'),
      con('kt', 'signal', 'vs', 'audio'),
      con('vs', 'audio', 'out', 'audio'),
    ],
  })

  const pool = poolOf(e, 'kt')
  check('two sources meeting puts a note reader on a VoiceSet',
    pool.voices[0].freq === undefined)

  let threw = null
  try {
    e.run(2)
    e.noteOn(60, 0.8, 1)
    e.run(4)
  } catch (err) {threw = err}

  check('...and an unwired `freq` there does not throw', !threw,
    threw ? `${threw.constructor.name}: ${threw.message}` : '')

  // Nothing to track is a pass-through, which is what `amount` 0 would give
  const kt = e.graph.components.get('kt')
  const sig = kt.inputs.signal[0], out = kt.outputs.signal[0]
  let same = true
  for (let i = 0; i < sig.length; i++) if (sig[i] !== out[i]) same = false
  check('...it passes the signal through untouched', same)
}


// ---- Voice Select ---------------------------------------------------------
// One voice, on voice 0, and silence otherwise.  Two properties, and the second
// is the one that bit: NOTHING CLEARS AN OUTPUT BUFFER between blocks, so a
// component that skips a write leaves its last block sitting there and the
// engine plays it again -- a fragment of a note that has already ended, looping
// at the block rate.  It used to skip the write for any voice that was not
// active, which is every voice as soon as its note went off.
console.log('\nVoice Select')
{
  const RATE = 48000
  const build = async sel => {
    const e = new Engine({rate: RATE})

    await e.load({
      components: {
        m:   {type: 'MIDIIn', x: 0, y: 0, inputs: {voices: {value: 4}}},
        pg:  {type: 'PhaseGen', x: 2, y: 0},
        ws:  {type: 'Waveshaper', x: 4, y: 0, inputs: {mode: {value: 'sine'}}},
        env: {type: 'ADSREnvelope', x: 6, y: 0,
          inputs: {attack: {value: 0.01}, decay: {value: 0.05},
            sustain: {value: 0.8}, release: {value: 0.05}}},
        vs:  {type: 'VoiceSelect', x: 8, y: 0, inputs: {voice: {value: sel}}},
        out: {type: 'AudioOut', x: 12, y: 0},
      },
      connections: [
        con('m', 'note', 'pg', 'note'), con('m', 'note', 'pg', 'note'),
        con('pg', 'phase', 'ws', 'phase'), con('ws', 'signal', 'env', 'audio'),
        con('m', 'note', 'env', 'gate'), con('env', 'audio', 'vs', 'audio'),
        con('vs', 'audio', 'out', 'audio'),
      ],
    })

    return e
  }

  const mag = (b, hz) =>
    20 * Math.log10(dftMag(b, 2000, 8192, hz, RATE) + 1e-30)

  // Two notes at once, on two slots: 110Hz and 220Hz
  for (const [sel, want, other] of [[0, 110, 220], [1, 220, 110]]) {
    const e = await build(sel)
    e.noteOn(45)
    e.run(5)
    e.noteOn(57)
    const held = e.run(100)[0]

    check(`voice ${sel} is the one that comes out`,
      mag(held, other) < mag(held, want) - 20,
      `${want}Hz ${mag(held, want).toFixed(0)} dB vs ${other}Hz ` +
      `${mag(held, other).toFixed(0)} dB`)
  }

  // ...and once the note ends it is SILENT, not a repeat of its last block
  {
    const e = await build(1)
    e.noteOn(45)
    e.run(5)
    e.noteOn(57)
    e.run(60)
    e.noteOff(57)              // the SELECTED voice goes off...
    const after = e.run(400)[0]   // ...while the other is still held

    let worst = 0
    for (let i = 30000; i < after.length; i++)
      worst = Math.max(worst, Math.abs(after[i]))

    check('a voice that has gone off leaves silence, not its last block',
      worst == 0, `peak ${worst.toExponential(1)}`)
  }

  // And it COLLAPSES, so what follows runs once rather than once per note
  {
    const {default: AudioComponent} =
      await import(join(WORK, 'engine/AudioComponent.js'))

    check('it collapses the domain',
      !!AudioComponent.getConfig('VoiceSelect').collapse)
  }

  // DISABLED it is a wire: every voice through, untouched, and the domain as
  // wide as it arrived.  A component that does no DSP must not shape the
  // domains either -- and must not be read as folding voices together in the
  // measure pass, which used to take `collapse` off the config alone.
  {
    const both = async disabled => {
      const e = new Engine({rate: RATE})

      await e.load({
        components: {
          m:   {type: 'MIDIIn', x: 0, y: 0, inputs: {voices: {value: 4}}},
          pg:  {type: 'PhaseGen', x: 2, y: 0},
          ws:  {type: 'Waveshaper', x: 4, y: 0,
            inputs: {mode: {value: 'sine'}}},
          vs:  {type: 'VoiceSelect', x: 8, y: 0, disabled,
            inputs: {voice: {value: 0}}},
          out: {type: 'AudioOut', x: 12, y: 0},
        },
        connections: [
          con('m', 'note', 'pg', 'note'), con('m', 'note', 'pg', 'note'),
          con('pg', 'phase', 'ws', 'phase'), con('ws', 'signal', 'vs', 'audio'),
          con('vs', 'audio', 'out', 'audio'),
        ],
      })

      e.noteOn(45)
      e.run(5)
      e.noteOn(57)

      return {out: e.run(120)[0],
        width: e.graph.components.get('vs')?.pool?.voices?.length}
    }

    const on  = await both(false)
    const off = await both(true)
    const lvl = (r, hz) =>
      20 * Math.log10(dftMag(r.out, 2000, 8192, hz, RATE) + 1e-30)

    check('switched off it passes the voice it was hiding',
      lvl(off, 220) > lvl(on, 220) + 20,
      `${lvl(off, 220).toFixed(0)} dB against ${lvl(on, 220).toFixed(0)} dB on`)
    check('...and the one it was passing, unchanged',
      Math.abs(lvl(off, 110) - lvl(on, 110)) < 1,
      `${lvl(off, 110).toFixed(0)} dB`)
    check('...leaving the domain as wide as it arrived',
      off.width == on.width, `${off.width} vs ${on.width}`)
  }
}


// ---- a Piano Roll voice keeps its release ---------------------------------
// Every voice must retire the same way: ACTIVE -> GRACE -> IDLE, held for as
// long as anything downstream keeps it live.  The roll used to retire its own
// voices instead, reading `voice.live` to decide -- and that read is always
// false, because the pool runs BEFORE the components and resets `live` to
// `voice.on`, which a roll-rooted pool never sets.  So every voice was cut on
// the last sample of its note, taking its release with it.
//
// Voice 0 escaped, being `keep`, which is what made it look like an engine that
// only kept the first note.  So the check is RELATIVE: the second note has to
// ring on past its end exactly as the first one does.
console.log('\na Piano Roll voice keeps its release')
{
  const RATE = 48000

  // A roll into a sine through an envelope with a release worth hearing, which
  // is what makes a lost voice audible rather than merely structural.
  const patch = async (notes, voices, release) => {
    const e = new Engine({rate: RATE})

    await e.load({
      components: {
        pr:  {type: 'PianoRoll', x: 0, y: 0,
          data: {banks: [{notes, play: {from: 0, bars: 4}}], bank: 0,
            scale: 'Chromatic',
            root: 0, scaleLock: true, channel: 0, snap: 0.25, lane: '',
            fold: false},
          inputs: {voices: {value: voices}, play: {value: 'loop'}}},
        pg:  {type: 'PhaseGen', x: 4, y: 0},
        ws:  {type: 'Waveshaper', x: 6, y: 0, inputs: {mode: {value: 'sine'}}},
        env: {type: 'ADSREnvelope', x: 8, y: 0,
          inputs: {attack: {value: 0.01}, decay: {value: 0.05},
            sustain: {value: 0.9}, release: {value: release}}},
        out: {type: 'AudioOut', x: 12, y: 0},
      },
      connections: [
        con('pr', 'note', 'pg', 'note'), con('pr', 'note', 'pg', 'note'),
        con('pg', 'phase', 'ws', 'phase'), con('ws', 'signal', 'env', 'audio'),
        con('pr', 'note', 'env', 'gate'), con('env', 'audio', 'out', 'audio'),
      ],
    })

    return e
  }

  // What the coloring decided: the spans each voice holds, in beats
  const held = e => e.graph.components.get('pr').comp.slots
    .map(s => s.map(ev => `${ev.t}..${ev.end}`).join(' '))

  const note = (t, dur, n = 60) => ({t, note: n, dur, vel: 0.8})

  // A2 over beats 0-4, A3 over beats 2-6, so they overlap and land on two
  // voices.  At 120bpm that is 0-2.0s and 1.0-3.0s.
  {
    const e   = await patch([note(0, 4, 45), note(2, 4, 57)], 4, 0.4)
    const out = e.run(1500)[0]
    const at  = (t, hz) => 20 * Math.log10(
      dftMag(out, Math.round(t * RATE), 4096, hz, RATE) + 1e-30)

    // Each note 0.2s past its own end, which is inside a 0.4s release
    const first  = at(2.2, 110)
    const second = at(3.2, 220)

    check('the first note rings on past its end', -40 < first,
      `${first.toFixed(0)} dB`)
    check('...and so does the second, on another voice',
      Math.abs(second - first) < 12,
      `${second.toFixed(0)} dB against the first's ${first.toFixed(0)} dB`)
  }


  // ---- ...and the coloring is what leaves it somewhere to ring ------------
  // A voice not used yet is taken before one that is merely free, so a line
  // rotates through the roster.  It used to take the lowest free voice, which
  // put a whole mono line on voice 0 -- and reusing the voice a note has just
  // finished on re-attacks it, so the tail that should have rung there is gone.
  console.log('\na Piano Roll rotates its voices')
  {
    const line = [note(0, 1), note(2, 1), note(4, 1), note(6, 1)]
    const v    = held(await patch(line, 4, 0.4))

    check('notes that do not overlap still take a voice each',
      v.length === 4, v.join(' | '))

    // Full, it comes back round to whichever has the most room around it
    const v2 = held(await patch([...line, note(8, 1)], 4, 0.4))
    check('...and the next one reuses the roomiest, not the lowest',
      v2.length === 4 && v2[0] === '0..1 8..9', v2.join(' | '))
  }


  console.log('\n...so a note`s release outlives the note after it')
  {
    // Two notes a beat apart under a 2s release: at 120bpm the first is over
    // at 0.5s and the second starts at 1.0s, so the first is still releasing
    // when it does.  Sharing a voice took 26 dB of that tail with it.
    const tail = async notes => {
      const out = (await patch(notes, 8, 2)).run(1200)[0]
      return 20 * Math.log10(
        dftMag(out, Math.round(1.2 * RATE), 4096, 110, RATE) + 1e-30)
    }

    const alone = await tail([note(0, 1, 45)])
    const both  = await tail([note(0, 1, 45), note(2, 1, 57)])

    check('the first note is still ringing under the second',
      Math.abs(both - alone) < 3,
      `${both.toFixed(0)} dB against ${alone.toFixed(0)} dB alone`)
  }


  console.log('\n...on the slots the pool keeps for exactly that')
  {
    const e  = await patch(
      Array.from({length: 12}, (_, i) => note(i, 1, 60 + i)), 4, 0.4)
    const pr = e.graph.components.get('pr')

    check('the pool carries twice the notes in slots',
      pr.pool.nVoices === 4 && pr.pool.voices.length === 8,
      `${pr.pool.nVoices} notes, ${pr.pool.voices.length} slots`)
    // The other half used to be handed out as polyphony, so an inspector
    // reading 4 sounded 8 and no release had anywhere to go
    check('...and the coloring stops at the notes',
      held(e).length === 4, `${held(e).length} voices used`)
  }


  console.log('\n...and what cannot fit is dropped whole')
  {
    // Six notes struck together with room for four.  There is nothing to cut
    // short -- every candidate starts at this instant -- so the two that do
    // not fit are the ones dropped.  Cutting one anyway left it zero beats
    // long, which dropped it silently AND left a dead span in the voice.
    const v = held(await patch(
      [0, 2, 4, 5, 7, 9].map(k => note(0, 1, 60 + k)), 4, 0.4))

    check('a chord too big for the voices keeps four whole notes',
      v.length === 4 && v.every(s => s === '0..1'), v.join(' | '))
  }


  console.log('\n...and the pattern is colored as a circle')
  {
    // Four notes at the top of the pattern and one running up to its end.  The
    // last has to share, and every voice is wanted again the moment the
    // pattern wraps -- so it takes the one whose turn comes latest, which is
    // where its release has room.  Idle time alone chose voice 0, whose note
    // is back the instant the loop comes round.
    const v = held(await patch([note(0, 0.125), note(0.125, 0.125),
      note(0.25, 0.125), note(0.375, 0.125), note(15, 1)], 4, 0.4))

    check('the note at the wrap takes the voice wanted last',
      v[3] === '0.375..0.5 15..16', v.join(' | '))
  }
}


// A CONTROL is not a collapse.  One mouse moves an XY Pad, so the gesture is
// one position -- but an axis is a port, and modulating it from something per
// voice has to give each voice its own.  The class used to say there was
// "nothing per-voice to compute" here, which is true of the gesture and false
// of the port.
{
  const e = await load({
    components: {
      midi: {type: 'MIDIIn', x: 0, y: 0, inputs: {voices: {value: 4}}},
      stk:  {type: 'VoiceStack', x: 4, y: 0, inputs: {stack: {value: 4}}},
      walk: {type: 'RandomWalk', x: 8, y: 0},
      pad:  {type: 'XYPad', x: 12, y: 0, inputs: {x: {value: 0}}},
      out:  {type: 'AudioOut', x: 16, y: 0},
    },
    connections: [
      con('midi', 'note', 'stk', 'signal'),
      con('stk', 'signal', 'walk', 'gate'),
      con('walk', 'signal', 'pad', 'x'),
      con('pad', 'x', 'out', 'audio'),
    ],
  })
  e.run(16)

  const pad  = e.graph.components.get('pad')
  const wide = e.graph.components.get('walk').width

  check('a modulated pad runs as wide as what modulates it',
    pad.width === wide, `${pad.width} vs ${wide}`)

  const vals = [...pad.outputs.x].slice(0, pad.width).map(v => v[0])
  check('...and each voice carries its own position',
    1 < new Set(vals.map(v => v.toFixed(6))).size,
    `${vals.length} voices, ${new Set(vals.map(v => v.toFixed(6))).size} distinct`)
}



// --- a domain per OUTPUT ------------------------------------------------------
// Every note source until now had ONE note output, so a pool per component and
// a pool per output were the same statement.  A Lanes lane is a domain of its
// own, which is the first time they differ: two lanes playing notes must not
// share voices, and each is as polyphonic as its own setting says (see
// docs/Lanes.md, VoiceDomains.polyPorts).
console.log('\na voice domain per note output')
{
  const notes = n => [{kind: 'note', at: 0, len: 4, play: {from: 0, bars: 4},
    notes: [{t: 0, dur: 1, note: 60 + n, vel: 0.8}]}]

  const graph = () => ({
    components: {
      lanes: {type: 'Lanes', x: 0, y: 0, data: {
        lanes: [
          {name: 'a', clips: notes(0), voices: 3},
          {name: 'b', clips: notes(7), voices: 5},
          {name: 'c', clips: []},                 // no note clips: mono
        ],
        order: [0, 1, 2], snap: true, laneH: 60}},
      pa:  {type: 'PhaseGen', x: 4, y: 0},
      pb:  {type: 'PhaseGen', x: 4, y: 4},
      pc:  {type: 'PhaseGen', x: 4, y: 8},
      wa:  {type: 'Waveshaper', x: 8, y: 0},
      wb:  {type: 'Waveshaper', x: 8, y: 4},
      wc:  {type: 'Waveshaper', x: 8, y: 8},
      out: {type: 'AudioOut', x: 12, y: 0},
    },
    // All the way to a sink: the plan walks UPSTREAM from one, so a chain that
    // ends nowhere is never planned and never runs (see BufferEngine.compile)
    connections: [
      {srcID: 'lanes', srcPort: 'note0', dstID: 'pa', dstPort: 'note'},
      {srcID: 'lanes', srcPort: 'note1', dstID: 'pb', dstPort: 'note'},
      {srcID: 'lanes', srcPort: 'note2', dstID: 'pc', dstPort: 'note'},
      {srcID: 'pa', srcPort: 'phase', dstID: 'wa', dstPort: 'phase'},
      {srcID: 'pb', srcPort: 'phase', dstID: 'wb', dstPort: 'phase'},
      {srcID: 'pc', srcPort: 'phase', dstID: 'wc', dstPort: 'phase'},
      {srcID: 'wa', srcPort: 'signal', dstID: 'out', dstPort: 'audio'},
      {srcID: 'wb', srcPort: 'signal', dstID: 'out', dstPort: 'audio'},
      {srcID: 'wc', srcPort: 'signal', dstID: 'out', dstPort: 'audio'},
    ],
  })

  const e    = await load(graph())
  const comp = e.graph.components.get('lanes')

  check('a lane with note clips roots a pool of its own',
    !!comp.pools?.get('note0') && !!comp.pools?.get('note1'))
  check('...and they are not the same pool',
    comp.pools.get('note0') !== comp.pools.get('note1'))
  check('a lane with NO note clips roots nothing',
    !comp.pools.has('note2'), [...comp.pools.keys()].join(' '))

  // Each is as wide as its own setting says, which is the point of the whole
  // change: a part does not take its polyphony from whatever else is in the
  // patch
  check('each is as wide as its lane asked for',
    comp.pools.get('note0').nVoices == 3 &&
    comp.pools.get('note1').nVoices == 5,
    `${comp.pools.get('note0').nVoices} ${comp.pools.get('note1').nVoices}`)

  // The component itself is voiceless -- it is not a voice of anything, its
  // lanes are
  check('the component runs mono', comp.pool === e.ctx.mono)

  // ...and the OUTPUT buffers are sized by the port rather than the component,
  // which is what a wire out of one carries
  const w = port => comp.outputs[port]?.gate?.length ?? comp.outputs[port]?.length
  check('a note output is as wide as its own pool',
    w('note0') == comp.pools.get('note0').voices.length, `${w('note0')}`)
  check('...and a mono one stays mono', w('note2') == 1, `${w('note2')}`)

  // The far end of each wire takes the width of the PORT it came from, not of
  // the component -- which is the bug this whole slice exists to make
  // impossible (see BufferEngine, poolFor)
  const width = id => e.graph.components.get(id).pool.voices.length
  check('what a lane feeds is as wide as that lane',
    width('pa') == comp.pools.get('note0').voices.length, `${width('pa')}`)
  check('...and the other lane`s consumer is its own width',
    width('pb') == comp.pools.get('note1').voices.length, `${width('pb')}`)
  check('...and they differ, so nothing was shared',
    width('pa') != width('pb'), `${width('pa')} ${width('pb')}`)
  check('a lane with no notes feeds a mono consumer', width('pc') == 1,
    `${width('pc')}`)

  // ...and the notes actually SOUND, on the voices of the lane they are on.
  // The two lanes hold different pitches, so where a note comes out says which
  // lane put it there.
  await e.run(8)

  // Every pitch the port's GATE is open on, which is what that lane sounded
  const freqs = port => {
    const buf = comp.outputs[port]
    const out = new Set()

    for (let v = 0; v < buf.length; v++)
      for (let i = 0; i < buf[v][0].length; i++)
        if (0 < buf[v][0][i]) out.add(Math.round(buf[v][1][i]))

    return [...out].sort((a, b) => a - b)
  }

  const a = freqs('note0'), b = freqs('note1')

  check('lane a sounds its own note', a.length == 1 && a[0] == 262, `${a}`)
  check('lane b sounds its own', b.length == 1 && b[0] == 392, `${b}`)
  check('...and neither is on the other`s output',
    !a.includes(392) && !b.includes(262))

  // A sequence is the other thing that feeds a note port -- a trigger and a
  // velocity, no pitch (see engine/kinds/SeqKind.js)
  // AWAITED.  Handing `check` the promise passes on truthiness alone and never
  // looks at a buffer -- which is exactly what it did the first time.
  check('a sequence triggers on the same port', await seqGate())

  async function seqGate() {
    const g = new Engine()

    await g.load({components: {
      l: {type: 'Lanes', x: 0, y: 0, data: {lanes: [{name: 's', clips: [
        {kind: 'seq', at: 0, len: 4, bars: 4, play: {from: 0, bars: 0.25},
          notes: [{t: 0, dur: 0.25, vel: 1}, {t: 0.5, dur: 0.25, vel: 1}]}]}],
        order: [0], snap: true, laneH: 60}},
      p: {type: 'PhaseGen', x: 4, y: 0},
      w: {type: 'Waveshaper', x: 8, y: 0},
      o: {type: 'AudioOut', x: 12, y: 0}},
      connections: [
        {srcID: 'l', srcPort: 'note0', dstID: 'p', dstPort: 'note'},
        {srcID: 'p', srcPort: 'phase', dstID: 'w', dstPort: 'phase'},
        {srcID: 'w', srcPort: 'signal', dstID: 'o', dstPort: 'audio'}],
    })

    // Long enough for the head to reach an event at 120bpm
    for (let b = 0; b < 400; b++) {
      await g.run(1)
      const buf = g.graph.components.get('l').outputs.note0

      for (let i = 0; i < buf[0][0].length; i++)
        if (0 < buf[0][0][i]) return true
    }

    return false
  }
}


// --- a lane's voices ---------------------------------------------------------
// One number for the pool a lane roots and the DSP that fills it.  They were
// two: the DSP took its default from the mono pool the Lanes is built on, so a
// chord on a lane never given a setting played one note on a pool eight wide.
// And an edit that moved a lane's width -- its first note clip, its voices --
// changed no port, so nothing re-ran the analysis and the lane stayed silent
// (Joseph, 2026-10-08).
console.log('\na lane\'s voices')
{
  const json  = JSON.stringify
  const chord = [{kind: 'note', at: 0, len: 4, play: {from: 0, bars: 1},
    notes: [0, 4, 7].map(d => ({t: 0, dur: 2, note: 60 + d, vel: 1}))}]
  const seq = [{kind: 'seq', at: 0, len: 4, play: {from: 0, bars: 1},
    notes: [{t: 0, dur: 2, vel: 1}]}]

  const graph = lanes => ({
    components: {
      l: {type: 'Lanes', x: 0, y: 0, data: {order: lanes.map((_, i) => i), lanes}},
      p: {type: 'PhaseGen', x: 4, y: 0},
      w: {type: 'Waveshaper', x: 8, y: 0},
      o: {type: 'AudioOut', x: 12, y: 0}},
    connections: [{srcID: 'l', srcPort: 'note0', dstID: 'p', dstPort: 'note'},
      {srcID: 'p', srcPort: 'phase', dstID: 'w', dstPort: 'phase'},
      {srcID: 'w', srcPort: 'signal', dstID: 'o', dstPort: 'audio'}],
  })

  // The pool's polyphony, and the voices whose gate is open mid-chord
  const state = e => {
    e.run(50)
    const comp = e.graph.components.get('l')
    const buf  = comp.outputs.note0

    return {n: comp.pools?.get('note0')?.nVoices,
      gated: buf.map((v, i) => v[0][100] ? i : -1).filter(i => 0 <= i)}
  }

  let s = state(await load(graph([{name: '', clips: chord}])))
  check('a lane with no setting is 8 voices', s.n == 8, `${s.n}`)
  check('...and sounds every note of a chord', json(s.gated) == '[0,1,2]',
    json(s.gated))

  s = state(await load(graph([{name: '', voices: 2, clips: chord}])))
  check('...or as many as it is given', s.n == 2 && json(s.gated) == '[0,1]',
    `${s.n} ${json(s.gated)}`)

  s = state(await load(graph([{name: '', voices: 4, clips: seq}])))
  check('a lane of sequences is one voice, whatever its setting', s.n == 1,
    `${s.n}`)

  const e = await load(graph([{name: '', clips: []}]))
  s = state(e)
  check('an empty lane roots no pool', s.n == undefined, `${s.n}`)

  e.edit('l', [['set', ['data', 'lanes', 0, 'clips'], chord]])
  s = state(e)
  check('...and its first note clip, drawn, roots one and sounds',
    s.n == 8 && json(s.gated) == '[0,1,2]', `${s.n} ${json(s.gated)}`)

  e.edit('l', [['set', ['data', 'lanes', 0, 'voices'], 2]])
  s = state(e)
  check('...and its voices, set, resize it', s.n == 2 && json(s.gated) == '[0,1]',
    `${s.n} ${json(s.gated)}`)
}

done('voices')
