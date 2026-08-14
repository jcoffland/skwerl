// Voice domains: who runs per-voice, and who runs once.
//
//   node test/voices.js
//
// Run test/build.sh first.  These are the properties the mono-by-default change
// was made for -- a keyboard must not reach a patch that never asked for it,
// and a collapse must actually narrow what follows it.
import {installGlobals, Engine, WORK, summarize} from './harness.js'
import {basic, poly} from './graphs.js'

await installGlobals()

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(44)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

const load = async (graph, warns) => {
  const e = new Engine()
  // Set before load: the analysis that warns runs in there
  if (warns) e.ctx.warn = m => warns.push(m)
  await e.load(graph)
  return e
}

const poolOf = (e, id) => e.graph.components.get(id).pool
const active = pool => pool.voices.filter(v => v.active).length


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
  const e = await load(poly())
  e.run(5)
  e.noteOn(60); e.noteOn(64); e.noteOn(67)
  e.run(20)

  check('MIDI In roots the global pool', poolOf(e, 'midi') === e.ctx.pool)
  check('...and taints downstream of itself',
    poolOf(e, 'ph') === e.ctx.pool && poolOf(e, 'env') === e.ctx.pool &&
    poolOf(e, 'flt') === e.ctx.pool)

  // Three notes, three voices -- the first lands on voice 0, which is the kept
  // one, so the count is three and not four.
  check('three keys, three voices', active(e.ctx.pool) === 3,
    `${active(e.ctx.pool)} active`)

  // The point of a collapse: the shared effect tail runs once, not per voice.
  check('Voice Sum is in the poly domain', poolOf(e, 'vsum') === e.ctx.pool)
  check('...and everything after it is mono',
    poolOf(e, 'dly') === e.ctx.mono && poolOf(e, 'out') === e.ctx.mono)
  check('...where exactly one voice runs', active(e.ctx.mono) === 1,
    `${active(e.ctx.mono)} active`)

  // Releasing has to let go.  Nothing downstream of the collapse can mark a
  // voice live any more, so the envelope is what holds it through its release.
  e.noteOff(60); e.noteOff(64); e.noteOff(67)
  e.run(40)
  check('...but not before the release has run',
    1 < active(e.ctx.pool), `${active(e.ctx.pool)} active`)

  e.run(120)   // past the 0.2s release and the 50ms grace
  check('released keys give their voices back, leaving the kept one',
    active(e.ctx.pool) === 1, `${active(e.ctx.pool)} active`)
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
    {srcID: 'hz2', srcPort: 'freq', dstID: 'ph2', dstPort: 'freq'},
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
    gp:   {type: 'GainPan', x: 12, y: 0},
    vsum: {type: 'VoiceSum', x: 16, y: 0},
    dly:  {type: 'Delay', x: 20, y: 0},
    out:  {type: 'AudioOut', x: 24, y: 0},
    ...mod.components,
  },
  connections: [
    con('midi', 'freq', 'ph', 'freq'),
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
    con('lhz', 'freq', 'lph', 'freq'),
    con('lph', 'phase', 'lws', 'phase'),
  ],
}

{
  const e = await load(modulated(randomLFO()))

  check('random source joins the domain it feeds',
    poolOf(e, 'rw') === e.ctx.pool)
  check('...taking the chain to that domain with it',
    poolOf(e, 'sh') === e.ctx.pool)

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

// Two domains: one instance cannot hold per-voice state for both, so it runs
// shared and says so rather than silently picking one.
{
  const g = modulated(randomLFO())
  g.components.pr  = {type: 'PianoRoll', x: 0, y: 16}
  g.components.gp2 = {type: 'GainPan', x: 12, y: 16}
  g.components.out2 = {type: 'AudioOut', x: 24, y: 16}
  g.connections.push(
    con('pr', 'gate', 'gp2', 'audio0'),
    con('gp2', 'audio', 'out2', 'audio'),
    con('sh', 'signal', 'gp2', 'gain0'))

  const warns = []
  const e = await load(g, warns)

  check('two domains: runs shared rather than guessing',
    poolOf(e, 'rw') === e.ctx.mono, `${warns.length} warning(s)`)
  check('...and is reported', warns.some(w => /voice domain/.test(w)),
    warns[0] ? `"${warns[0].slice(0, 46)}..."` : 'none')

  // Analysis runs on every shape change; an unfixed patch must not warn again
  const before = warns.length
  e.graph.command('set-value', {id: 'gp', key: 'disabled', end: true})
  check('...once, not on every later edit', warns.length === before,
    `${warns.length - before} extra`)
}

// Voice stacking: a domain that is N voices wide per voice of its parent.
//
// The stack goes where the voice BEGINS -- between the note and the oscillator
// -- so the oscillators are per stack voice and a Spread can detune them.
// Stacking after the oscillator would only make identical copies.
const stacked = (n, mode = 'all', extra = {}) => ({
  components: {
    midi: {type: 'MIDIIn', x: 0, y: 0},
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
    con('midi', 'freq', 'stk', 'signal'),
    con('stk', 'signal', 'ph', 'freq'),
    con('ph', 'phase', 'ws', 'phase'),
    con('ws', 'signal', 'flt', 'audio'),
    con('flt', 'audio', 'vsum', 'audio'),
    con('vsum', 'audio', 'dly', 'audio'),
    con('dly', 'audio', 'out', 'audio'),
    ...(extra.connections ?? []),
  ],
})

const width = (e, id) => e.graph.components.get(id).pool.voices.length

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
  const e = await load(stacked(8, 'stack'))
  const midi = width(e, 'midi')

  check('stack mode narrows by one level, not to mono',
    width(e, 'dly') === midi, `${width(e, 'flt')} -> ${width(e, 'dly')}`)
  check('...which is the parent domain itself',
    e.graph.components.get('dly').pool === e.graph.components.get('midi').pool)
}

// A single stack cannot exceed the cap -- its own maximum of 16 is 64 voices at
// default polyphony, which is the cap exactly.  Chaining is what the cap is
// for, and it is refused and reported, never clamped.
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
    connections: [con('flt', 'audio', 'stk2', 'audio'),
      con('stk2', 'audio', 'vsum', 'audio')],
  }), warns)

  check('a chained stack past the cap does not widen',
    width(e, 'stk2') === width(e, 'flt'), `${width(e, 'stk2')}`)
  check('...and says so', warns.some(w => /voices/.test(w)),
    warns[0] ? `"${warns[0].slice(0, 40)}..."` : 'none')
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
  check('...and spreads min..max across it',
    JSON.stringify(got) === JSON.stringify([-1, -0.3333, 0.3333, 1]),
    got.join(' '))
}

// Structure is not enough -- a stack has to make a different sound.  Detune the
// copies through the Spread and the result must differ from the same stack
// without one, which would be N identical voices and nothing but level.
{
  // Per-voice filter cutoff: `mod` has to be dialled in, or an unmodulated port
  // just clamps the raw signal into its range and every voice lands on the min.
  const detune = {
    components: {
      spr: {type: 'VoiceSpread', x: 12, y: 8,
        inputs: {min: {value: -1}, max: {value: 1}}},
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
        spr:  {type: 'VoiceSpread', x: 4, y: 8,
          inputs: {min: {value: 0.1}, max: {value: 1}}},
        kon:  {type: 'Constant', x: 0, y: 12, inputs: {value: {value: 10}}},
        math: {type: 'Math', x: 8, y: 8, inputs: {op: {value: 'x'}}},
        rat:  {type: 'Ratio', x: 8, y: 0},
        ph:   {type: 'PhaseGen', x: 12, y: 0},
        ws:   {type: 'Waveshaper', x: 16, y: 0,
          inputs: {mode: {value: 'sine'}}},
        scope:{type: 'SignalScope', x: 8, y: 16},
        vsum: {type: 'VoiceSum', x: 24, y: 0},
        out:  {type: 'AudioOut', x: 28, y: 0},
      },
      connections: [
        con('midi', 'freq', 'stk', 'signal'),
        con('stk', 'signal', 'rat', 'signal'),
        con('spr', 'signal', 'math', 'x'),
        con('kon', 'value', 'math', 'y'),
        con('math', 'signal', 'rat', 'numer'),
        con('math', 'signal', 'scope', 'signal'),
        con('rat', 'signal', 'ph', 'freq'),
        con('ph', 'phase', 'ws', 'phase'),
        con('ws', 'signal', 'vsum', 'audio'),
        con('vsum', 'audio', 'out', 'audio'),
      ],
    }
    if (gate) g.connections.push(con('midi', 'gate', 'scope', 'gate'))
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

  // The Scope follows the wire into the MIDI domain, as it should -- it just no
  // longer drags the Spread out of the stack with it.
  check('...though the display itself moves domain',
    poolOf(gated.e, 'scope') === gated.e.ctx.pool &&
    poolOf(gated.e, 'spr') !== gated.e.ctx.pool,
    `scope=${gated.e.graph.components.get('scope').pool.voices.length} ` +
    `spr=${gated.e.graph.components.get('spr').pool.voices.length}`)

  // Two unrelated note sources still are a conflict
  const g = scoped(false)
  g.components.pr = {type: 'PianoRoll', x: 0, y: 24}
  g.components.gp = {type: 'GainPan', x: 8, y: 24}
  g.connections.push(con('pr', 'gate', 'gp', 'audio0'),
    con('math', 'signal', 'gp', 'gain0'))

  const warns = []
  const e = await load(g, warns)
  check('unrelated domains are still a real conflict',
    poolOf(e, 'spr') === e.ctx.mono && warns.some(w => /voice domain/.test(w)),
    `${warns.length} warning(s)`)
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
      vsum: {type: 'VoiceSum', x: 16, y: 0},
      out:  {type: 'AudioOut', x: 20, y: 0},
    },
    connections: [
      con('hz', 'freq', 'ph', 'freq'),
      con('ph', 'phase', 'ws', 'phase'),
      con('ws', 'signal', 'kt', 'signal'),
      con('midi', 'freq', 'kt', 'freq'),
      con('kt', 'signal', 'scope', 'signal'),
      con('kt', 'signal', 'vsum', 'audio'),
      con('vsum', 'audio', 'out', 'audio'),
    ],
  })

  const scope = e.graph.components.get('scope').comp
  const gaps  = vo =>
    scope.rings[vo].reduce((n, x) => n + (isFinite(x) ? 0 : 1), 0)

  e.run(2)
  e.noteOn(60); e.noteOn(64)
  e.run(60)
  check('a sounding voice fills its window', gaps(1) === 0, `${gaps(1)}/128`)

  e.noteOff(64)
  e.run(60)                       // past release and grace: voice 1 goes idle
  e.noteOn(67)                    // ...and is handed to a new note
  e.run(6)

  check('a restarted voice shows no history', 100 < gaps(1), `${gaps(1)}/128`)

  e.run(60)
  check('...and fills in again over one sweep', gaps(1) === 0, `${gaps(1)}/128`)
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
        ph:   {type: 'PhaseGen', x: 12, y: 0},
        ws:   {type: 'Waveshaper', x: 16, y: 0,
          inputs: {mode: {value: 'sine'}}},
        scope: {type: 'SignalScope', x: 8, y: 16,
          inputs: {show: {value: show}}},
        vsum: {type: 'VoiceSum', x: 24, y: 0},
        out:  {type: 'AudioOut', x: 28, y: 0},
      },
      connections: [
        con('midi', 'freq', 'stk', 'signal'),
        con('stk', 'signal', 'rat', 'signal'),
        con('rat', 'signal', 'ph', 'freq'),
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

console.log(failed ? `\n${failed} check(s) failed` : '\nvoice domains ok')
process.exit(failed ? 1 : 0)
