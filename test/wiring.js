// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What a wire resolves to before the plan ever sees it.
//
//   node test/wiring.js
//
// Run test/build.sh first.  A Node is a relay -- syntactic sugar for a fan-out
// you want to re-point in one move -- and the point of it is that it costs
// NOTHING: the graph resolves through it, so no step is compiled, no buffer is
// allocated, and what each consumer reads is the real producer's own.
import {installGlobals, Engine, summarize} from './lib/harness.js'
import {check, done} from './lib/check.js'

await installGlobals()

const con = (srcID, srcPort, dstID, dstPort) =>
  ({srcID, srcPort, dstID, dstPort})

const load = async (components, connections) => {
  for (const c of Object.values(components)) {
    c.inputs  ??= {}
    c.outputs ??= {}
    c.state   ??= {}
  }

  const e = new Engine()
  await e.load({components, connections})
  return e
}

// A note through an envelope, and a gate that either goes straight there or
// takes the scenic route
const voice = (extra = {}) => ({
  midi: {type: 'MIDIIn', x: 0, y: 0},
  ph:   {type: 'PhaseGen', x: 4, y: 0},
  ws:   {type: 'Waveshaper', x: 8, y: 0, inputs: {mode: {value: 'saw'}}},
  env:  {type: 'ADSREnvelope', x: 12, y: 0,
    inputs: {attack: {value: 0.01}, release: {value: 0.1}}},
  vsum: {type: 'VoiceSum', x: 16, y: 0},
  out:  {type: 'AudioOut', x: 20, y: 0},
  ...extra,
})

const chain = [
  con('midi', 'note', 'ph', 'note'),
  con('ph', 'phase', 'ws', 'phase'),
  con('ws', 'signal', 'env', 'audio'),
  con('env', 'audio', 'vsum', 'audio'),
  con('vsum', 'audio', 'out', 'audio'),
]

const play = e => summarize(e.run(80,
  {4: x => {x.noteOn(60); x.noteOn(64)}, 50: x => x.noteOff(60)}))


// A relay changes what the graph looks like and nothing else.  Sample for
// sample: the transfer a consumer runs is chosen from the producer it resolved
// to, so there is not so much as a rounding difference to find.
{
  const direct = await load(voice(),
    [...chain, con('midi', 'note', 'env', 'gate')])

  const relay = await load(voice({n: {type: 'Node', x: 2, y: 8}}),
    [...chain, con('midi', 'note', 'n', 'in'), con('n', 'out', 'env', 'gate')])

  const a = play(direct), b = play(relay)
  check('a relay changes nothing about the audio', a.sum === b.sum,
    `${a.peak[0].toFixed(4)} vs ${b.peak[0].toFixed(4)}`)

  const node = relay.graph.components.get('n')
  check('...costs no buffers', !Object.keys(node.inputs).length &&
    !Object.keys(node.outputs).length)
  check('...and no step in the plan',
    !relay.graph.bufEngine.order?.some(c => c.id == 'n'))

  const src = relay.graph.components.get('env').sourceAt('gate').con
  check('...because the consumer holds the producer itself',
    src.srcID == 'midi' && src.srcPort == 'note', `${src.srcID}.${src.srcPort}`)
}


// Connections arrive one at a time and in whatever order the file or the user
// gives them, so a relay has to catch up with its consumers rather than the
// other way round.  Two of them in series, wired backwards.
{
  const e = await load(voice({n1: {type: 'Node', x: 2, y: 8},
    n2: {type: 'Node', x: 4, y: 8}}), chain)

  const g   = e.graph
  const add = c => {g.graph.connections.push(c); g.onAddConnection(c)}
  const gate = () => g.components.get('env').sourceAt('gate')?.con

  add(con('n2', 'out', 'env', 'gate'))    // the consumer first
  add(con('n1', 'out', 'n2', 'in'))       // ...then the middle of the chain
  check('a relay with no source feeds nothing', !gate())

  add(con('midi', 'note', 'n1', 'in'))    // ...and the source last
  check('...and wiring one re-points everything past it',
    gate()?.srcID == 'midi', `${gate()?.srcID}.${gate()?.srcPort}`)

  const s = summarize(e.run(60, {4: x => x.noteOn(60)}))
  check('...which is a patch that sounds', 0.1 < s.peak[0],
    s.peak[0].toFixed(4))

  g.graph.connections = g.graph.connections
    .filter(c => !(c.srcID == 'midi' && c.dstID == 'n1'))
  g.onDelConnection(con('midi', 'note', 'n1', 'in'))

  check('...and unwiring it lets go again', !gate())
}


// Nothing about a relay is per type: it never sees the signal, so whatever the
// producer sends is what the consumer's own port takes in.  An enum is the
// case that proves it -- there is no buffer involved at all, and the choice is
// resolved from the number at the far end.
{
  const shaper = extra => voice(extra)
  const wire   = [
    con('midi', 'note', 'ph', 'note'),
    con('midi', 'note', 'ns', 'note'),
    con('ph', 'phase', 'ws', 'phase'),
    con('ws', 'signal', 'env', 'audio'),
    con('midi', 'note', 'env', 'gate'),
    con('env', 'audio', 'vsum', 'audio'),
    con('vsum', 'audio', 'out', 'audio'),
  ]

  const direct = await load(shaper(),
    [...wire, con('midi', 'note', 'ws', 'mode')])
  direct.run(2); direct.noteOn(60, 0.9); direct.run(10)

  const relay = await load(shaper({n: {type: 'Node', x: 2, y: 8}}),
    [...wire, con('midi', 'note', 'n', 'in'), con('n', 'out', 'ws', 'mode')])
  relay.run(2); relay.noteOn(60, 0.9); relay.run(10)

  const a = direct.graph.components.get('ws').inputs.mode
  const b = relay.graph.components.get('ws').inputs.mode

  // Which also covers the port that could not be wired at all: `connect` tested
  // the BUFFER, and an enum has none, so the UI drew the wire and the engine
  // dropped it
  check('an enum input takes what a number selects', a == 'square', a)
  check('...through a relay just the same', b == a, b)
}


// A relay inside a compound.  Its input is not a connection of its own -- the
// face port maps straight onto it -- so what it stands in front of has to come
// from what the relay itself resolved, not from the connection list.
{
  const e = await load(voice({
    cmp: {type: 'compound', x: 6, y: 8, name: 'Relay', width: 2, height: 1,
      inputs: {in: {type: 'auto'}}, outputs: {out: {type: 'auto'}},
      ui: [{ui: 'port', input: 'in', ref: {id: 'n', port: 'in'}},
        {ui: 'port', output: 'out', ref: {id: 'n', port: 'out'}}],
      data: {graph: {components: {n: {type: 'Node', x: 0, y: 0,
        inputs: {}, outputs: {}, state: {}}}, connections: []}}},
  }), [...chain, con('midi', 'note', 'cmp', 'in'),
    con('cmp', 'out', 'env', 'gate')])

  const gate = e.graph.components.get('env').sourceAt('gate')?.con
  check('a relay on a compound face resolves through both',
    gate?.srcID == 'midi', `${gate?.srcID}.${gate?.srcPort}`)

  const s = summarize(e.run(60, {4: x => x.noteOn(60)}))
  check('...and the patch sounds', 0.1 < s.peak[0], s.peak[0].toFixed(4))
}


// A relay pointed at itself produces nothing, and must not hang the resolver
{
  const e = await load(voice({n1: {type: 'Node', x: 2, y: 8},
    n2: {type: 'Node', x: 4, y: 8}}), chain)

  const g   = e.graph
  const add = c => {g.graph.connections.push(c); g.onAddConnection(c)}

  add(con('n1', 'out', 'n2', 'in'))
  add(con('n2', 'out', 'n1', 'in'))       // ...and round we go
  add(con('n2', 'out', 'env', 'gate'))

  check('a loop of relays resolves to nothing',
    !g.components.get('env').sourceAt('gate'))
}


// An `auto` port takes the type of what it is wired to.  A Voice Stack used to
// declare a signal pair AND an audio pair to carry either; now it declares one
// port, and what runs through it decides what it is.
const stack = (src, dst) => ({
  components: {
    midi: {type: 'MIDIIn', x: 0, y: 0},
    // A lane on its own, for the cases that need a bare SIGNAL in: a note
    // source speaks the bundle now, and taking it apart is what this is for
    ns:   {type: 'NoteSplit', x: 2, y: 4},
    ph:   {type: 'PhaseGen', x: 4, y: 0},
    ws:   {type: 'Waveshaper', x: 8, y: 0, inputs: {mode: {value: 'saw'}}},
    stk:  {type: 'VoiceStack', x: 12, y: 0, inputs: {stack: {value: 2}}},
    gp:   {type: 'MixPan', x: 16, y: 0},
    vsum: {type: 'VoiceSum', x: 20, y: 0, inputs: {mode: {value: 'stack'}}},
    vs2:  {type: 'VoiceSum', x: 24, y: 0},
    out:  {type: 'AudioOut', x: 28, y: 0},
  },
  connections: [
    con('midi', 'note', 'ph', 'note'),
    con('ph', 'phase', 'ws', 'phase'),
    con('midi', 'note', 'ns', 'note'),
    con(...src, 'stk', 'signal'),
    con('stk', 'signal', ...dst),
    con('gp', 'audio', 'vsum', 'audio'),
    con('vsum', 'audio', 'vs2', 'audio'),
    con('vs2', 'audio', 'out', 'audio'),
  ],
})

const stacked = (src, dst) => load(...Object.values(stack(src, dst)))

{
  // A control signal in: the port is a signal, and so is the output
  const e = await stacked(['ns', 'freq'], ['gp', 'gain0'])
  const stk = e.graph.components.get('stk')

  e.run(4)
  e.noteOn(60)
  e.run(8)

  check('an auto port takes the type of its source',
    stk.config.inputs.signal._type == 'signal', stk.config.inputs.signal._type)
  check('...and the output it feeds follows the input',
    stk.config.outputs.signal._type == 'signal')
  check('...with the buffer shaped to match',
    stk.inputs.signal[0] instanceof Float32Array)
  check('...carrying what came in', 261 < stk.outputs.signal[0][0],
    stk.outputs.signal[0][0].toFixed(1))
}

{
  // Audio in, through the same port
  const e = await stacked(['ws', 'signal'], ['gp', 'audio0'])
  const stk = e.graph.components.get('stk')

  e.run(4)
  e.noteOn(60)
  e.run(8)

  const src = stk.inputs.signal[0]
  const dst = stk.outputs.signal[0]

  check('...or audio, on the same port',
    stk.config.inputs.signal._type == 'audio', stk.config.inputs.signal._type)
  check('...as a channel pair', Array.isArray(src) && src.length == 2)
  check('...copied through', dst[0][0] === src[0][0] && dst[1][0] === src[1][0],
    dst[0][0].toFixed(4))
}

// A retype is a re-view, not a reallocation: everything holding the buffer
// keeps its reference.  Lanes are allocated as a type first asks for them --
// an auto port that only ever carries a signal never pays for a pair -- and
// every lane is cleared on the way in, so nothing a port held as one shape can
// be read back as another (see AudioComponent.AutoBuffer).
{
  const e    = await stacked(['ns', 'freq'], ['gp', 'gain0'])
  const stk  = e.graph.components.get('stk')
  const ins  = stk.inputs.signal
  const out  = stk.outputs.signal
  const auto = stk.autos.get(stk.config.inputs.signal)

  check('a signal-typed auto port carries one lane',
    auto.lanes[0].length == 1, auto.lanes[0].length)

  // Dirty the lane it does write, so what is measured is the clear on the way in
  auto.lanes[0][0].fill(9)

  stk.config.inputs.signal._type  = 'audio'
  stk.config.outputs.signal._type = 'audio'
  stk.applyTypes()

  check('a retype keeps the buffer it hands out',
    stk.inputs.signal === ins && stk.outputs.signal === out)
  check('...re-viewed to the new shape', Array.isArray(stk.inputs.signal[0]))
  check('...growing a lane for the shape it moved to',
    auto.lanes[0].length == 2, auto.lanes[0].length)
  check('...with nothing left of the old one',
    stk.inputs.signal[0][0][0] === 0 && stk.inputs.signal[0][1][0] === 0)
}


// A Voice Sum and a Voice Select are the same operation whatever the port
// carries: summing the notes held, or taking one of them, is as useful on a
// modulation as it is on audio, and both used to be audio-only.
//
// The note bus through the fold, and a mono tone at whatever came out of it.
// `scalar` puts a Note in the way, whose `note` output is one number per voice
// rather than a buffer -- the third shape an auto port settles on.
const fold = async (type, inputs = {}, scalar = false) => {
  const e = await load({
    midi: {type: 'MIDIIn', x: 0, y: 0},
    ns:   {type: 'NoteSplit', x: 2, y: 4},
    nc:   {type: 'NoteConst', x: 4, y: 0},
    fold: {type, x: 8, y: 0, inputs},
    // An oscillator takes a note, so a computed frequency is joined back into
    // one -- which is what wiring a single lane into a note port is for
    nj:   {type: 'NoteJoin', x: 10, y: 4},
    ph:   {type: 'PhaseGen', x: 12, y: 0},
    ws:   {type: 'Waveshaper', x: 16, y: 0, inputs: {mode: {value: 'sine'}}},
    out:  {type: 'AudioOut', x: 20, y: 0},
  }, [
    con('midi', 'note', 'ns', 'note'),
    con('ns', 'freq', 'nc', 'note'),
    con(...(scalar ? ['nc', 'note'] : ['ns', 'freq']), 'fold', 'audio'),
    con('fold', 'audio', 'nj', 'freq'),
    con('nj', 'note', 'ph', 'note'),
    con('ph', 'phase', 'ws', 'phase'),
    con('ws', 'signal', 'out', 'audio'),
  ])

  e.run(4)
  e.noteOn(45)        // 110 Hz...
  e.run(4)
  e.noteOn(57)        // ...and 220, on the next slot
  e.run(8)

  return e.graph.components.get('fold')
}

{
  const sum = await fold('VoiceSum')

  check('a Voice Sum takes the type of what it is wired to',
    sum.config.inputs.audio._type == 'signal', sum.config.inputs.audio._type)
  check('...with its output following',
    sum.config.outputs.audio._type == 'signal')
  check('...and the notes held summed onto voice 0',
    Math.abs(sum.outputs.audio[0][0] - 330) < 0.5,
    sum.outputs.audio[0][0].toFixed(1))
}

{
  const sel = await fold('VoiceSelect', {voice: {value: 1}})

  check('a Voice Select carries a signal on the same port',
    sel.config.outputs.audio._type == 'signal',
    sel.config.outputs.audio._type)
  check('...handing the voice it picked to voice 0',
    Math.abs(sel.outputs.audio[0][0] - 220) < 0.5,
    sel.outputs.audio[0][0].toFixed(1))
}

// A scalar port is a number per voice, not a buffer, so the fold has to add and
// assign rather than accumulate into one
{
  const sum   = await fold('VoiceSum', {}, true)
  const want  = sum.pool.voices
    .reduce((t, v, vo) => v.active ? t + sum.inputs.audio[vo] : t, 0)

  check('a fold on a scalar port is a number, not a buffer',
    typeof sum.outputs.audio[0] == 'number', sum.config.outputs.audio._type)
  check('...carrying the sum of what the voices held',
    sum.outputs.audio[0] === want, `${sum.outputs.audio[0]} vs ${want}`)
}


done('wiring')
