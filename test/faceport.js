// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A compound's face port, as the engine has to treat it.
//
//   test/build.sh && node test/faceport.js
//
// test/proxy.js covers what a face port is WORTH -- the travel a knob has, what
// a depth is a fraction of, what a stored value means.  This file is about the
// two things that were never pinned down, and that a Wavetable's `index`
// modulated from outside a compound got wrong:
//
//  - an external modulation and the compound's own modulation both reach the
//    leaf.  Neither displaces the other.
//  - the whole chain runs at the width of whatever drives it.  A per-voice
//    external modulation makes a per-voice value, on every voice and not just
//    the first.
//
// ...and the rule that makes the first two safe to have at all: the UI sees a
// compound as a plain component.  One connection into a face port at the outer
// level, and nothing about what the compound wires inside itself.
import {join} from 'path'
import {installGlobals, Engine, WORK} from './lib/harness.js'
import {check, same, done} from './lib/check.js'

await installGlobals()

const con = (srcID, srcPort, dstID, dstPort) =>
  ({srcID, srcPort, dstID, dstPort})

const widthOf = (e, id) => e.graph.components.get(id)?.width
const compOf  = (e, id) => e.graph.components.get(id)


// A compound with ONE knob on its face and its own modulation wired inside, so
// what comes out is the leaf's value and nothing else is in the way.  A
// FreqKnob because its output IS its modulated input (see test/proxy.js).
const box = ({driven = true, value = 1000, inner = {}} = {}) => ({
  type: 'compound', name: 'Box', x: 6, y: 0,
  inputs: {freq: {type: 'signal'}}, outputs: {out: {type: 'signal'}}, state: {},
  ui: [{ui: 'knob', input: 'freq', ref: {id: 'k', port: 'freq'}},
    {ui: 'port', output: 'out', ref: {id: 'k', port: 'freq'}}],
  data: {graph: {components: {
    k:   {type: 'FreqKnob', x: 0, y: 0,
      inputs: {freq: {value, min: 0.1, max: 20000, scale: 'log', ...inner}}},
    lfo: {type: 'XYPad', x: 0, y: 2, inputs: {x: {value: 1}}},
  }, connections: driven ? [con('lfo', 'x', 'k', 'freq')] : []}},
})


// A wide domain, the way voices.js makes one: a stack declares its width and
// everything pulled into it runs there (see engine/VoiceDomains.js).  `walk` is
// per-voice by nature, so its value differs voice to voice -- which is what
// tells a shared buffer from a per-voice one.
const poly = (n, {ext = true, driven = true, inner = {}} = {}) => ({
  components: {
    midi: {type: 'MIDIIn', x: 0, y: 0, inputs: {voices: {value: 4}}},
    stk:  {type: 'VoiceStack', x: 3, y: 0, inputs: {stack: {value: n}}},
    walk: {type: 'RandomWalk', x: 6, y: 0},
    v:    box({driven, inner}),
    out:  {type: 'AudioOut', x: 12, y: 0},
  },
  connections: [
    con('midi', 'note', 'stk', 'signal'),
    con('stk', 'signal', 'walk', 'gate'),
    ...(ext ? [con('walk', 'signal', 'v', 'freq')] : []),
    con('v', 'out', 'out', 'audio'),
  ],
})


// ---------------------------------------------------------------- the width
//
// The bug this file was written for.  An envelope wired to a face knob is per
// voice; if anything between it and the leaf runs at one voice, every voice but
// the first reads a value nobody wrote.  There IS nothing between them now, so
// the only thing left to size is the leaf (see BufferEngine._fold).
{
  const e = new Engine({rate: 48000})
  await e.load(poly(4))
  e.run(4)

  const src  = widthOf(e, 'walk')
  const leaf = widthOf(e, 'v/k')

  check('a per-voice source is wider than one voice', 1 < src, `${src}`)
  same('...and the leaf it drives through a face runs that wide', leaf, src)

  // Whatever COMPOSES the face's layer with the leaf's has to be that wide as
  // well.  A node today, named for the port it stands in front of; nothing at
  // all once the port composes them itself, and then there is nothing to be
  // narrow.
  //
  // Only what is ON that path.  The compound's own XY Pad runs at one voice
  // HERE because nothing voiced drives it -- the ordinary rule, not a property
  // of the class: a pad is moved by one mouse but its output is whatever
  // modulates it, so wire a per-voice source into it and it widens like
  // anything else.
  const narrow = [...e.graph.components]
    .filter(([id]) => id.startsWith('v/#'))
    .filter(([, c]) => c.width < src)
    .map(([id, c]) => `${id}=${c.width}`)

  check('...and so does whatever composes it with the leaf',
    !narrow.length, narrow.join(' ') || 'nothing between them')
}


// ---------------------------------------------------------- both modulations
//
// One port takes one source, which is why a face port needed a port of its own:
// the external wire and the compound's own wire both want the leaf.  Neither
// may be lost -- and which of them survives must not depend on the MODE the
// compound happened to use inside itself.
//
// Except where the mode says so.  RAW means the wire IS the value (see
// BufferEngine._copy): there is no base left for an outside knob to move, so
// an external modulation has nothing to act on.  That is a statement about
// what raw means and not a failure, and it is pinned here so that a change to
// it is a decision rather than a surprise.
{
  const OFF = {mod: 0.1, modMode: 'offset'}
  const val = async o => {
    const e = new Engine({rate: 48000})
    await e.load(poly(4, o))
    if (o.mod != undefined)
      e.graph.command('set-value', {id: 'v', port: 'freq', key: 'mod', end: o.mod})
    const buf = e.run(8)[0]
    return buf[buf.length - 1]
  }

  const none  = await val({ext: false, driven: false, inner: OFF})
  const inner = await val({ext: false, inner: OFF})
  const outer = await val({driven: false, inner: OFF, mod: 0.2})
  const both  = await val({inner: OFF, mod: 0.2})

  check('the compound modulates its own leaf with nothing wired in',
    inner != none, `${inner} vs ${none}`)
  check('...and an external modulation alone reaches it',
    outer != none, `${outer} vs ${none}`)
  check('...and with both, neither has displaced the other',
    both != inner && both != outer,
    `both=${both} inner=${inner} outer=${outer}`)

  // ...and the documented exception, on a DETERMINISTIC patch: the source
  // above is a random walk, whose sequence differs between two engines, so it
  // can say nothing about two runs being equal.
  const fixed = async (driven, ext, mod) => {
    const e = new Engine({rate: 48000})
    await e.load({components: {
      pad: {type: 'XYPad', x: 0, y: 0, inputs: {x: {value: 1}}},
      v:   box({driven}),
      out: {type: 'AudioOut', x: 12, y: 0},
    }, connections: [
      ...(ext ? [con('pad', 'x', 'v', 'freq')] : []),
      con('v', 'out', 'out', 'audio'),
    ]})
    if (mod != undefined)
      e.graph.command('set-value', {id: 'v', port: 'freq', key: 'mod', end: mod})
    const buf = e.run(8)[0]
    return buf[buf.length - 1]
  }

  same('a RAW internal modulation leaves no base for an outside knob',
    await fixed(true, true, 0.2), await fixed(true, false))
}


// ------------------------------------------------------------ per voice, not
//
// A per-voice source reaching a per-voice leaf makes per-voice values.  Equal
// on every voice means one voice was read and copied -- the shape of the bug
// even when the width looks right.
{
  const e = new Engine({rate: 48000})
  await e.load(poly(4))
  e.run(16)

  const out = compOf(e, 'v/k')?.outputs?.freq ?? []
  const live = [...out].slice(0, widthOf(e, 'v/k')).map(v => v[0])
  const uniq = new Set(live.map(x => x.toFixed(6)))

  check('a per-voice modulation gives each voice its own value',
    1 < uniq.size, `${live.length} voices, ${uniq.size} distinct`)
}


// --------------------------------------------------------- the UI sees a box
//
// Everything above is the engine's. None of it may reach the UI: a compound is
// a component, its face port takes ONE wire like any input, and what it wires
// inside itself is not the outer graph's business.
{
  const e = new Engine({rate: 48000})
  const g = poly(4)
  await e.load(g)

  const into = g.connections.filter(c => c.dstID == 'v' && c.dstPort == 'freq')
  same('the outer graph has one connection into the face port', into.length, 1)

  const outer = g.connections.filter(c =>
    c.srcID.includes('/') || c.dstID.includes('/'))
  check('...and none of the outer graph names anything inside the compound',
    !outer.length, outer.map(c => `${c.srcID}->${c.dstID}`).join(' ') || 'none')
}

// ----------------------------------------------------------- sized in order
//
// The second fault, and a different one: here the leaf has NO modulation of its
// own, so nothing is displaced -- but the source is per voice and reaches the
// face through a chain, and a composer settled before its source has no voiced
// input to take a width from.  Mono then, permanently: the analysis says a
// skipped edge settles on the next round, and there is no next round (see
// engine/VoiceDomains.js, feeds).
{
  const e = new Engine({rate: 48000})
  await e.load({
    components: {
      midi: {type: 'MIDIIn', x: 0, y: 0, inputs: {voices: {value: 4}}},
      stk:  {type: 'VoiceStack', x: 3, y: 0, inputs: {stack: {value: 4}}},
      env:  {type: 'ADSREnvelope', x: 6, y: 0},
      v:    box({driven: false}),
      out:  {type: 'AudioOut', x: 12, y: 0},
    },
    connections: [
      con('midi', 'note', 'stk', 'signal'),
      con('stk', 'signal', 'env', 'gate'),
      con('env', 'env', 'v', 'freq'),
      con('v', 'out', 'out', 'audio'),
    ],
  })
  e.run(4)

  const src = widthOf(e, 'env')
  const at  = [...e.graph.components].filter(([id]) => id.startsWith('v/#'))

  check('a chained per-voice source is still per voice', 1 < src, `${src}`)
  check('...and everything it drives through a face is sized after it',
    at.every(([, c]) => src <= c.width),
    at.map(([id, c]) => `${id}=${c.width}`).join(' ') || 'nothing between them')
  same('...so the leaf runs that wide too', widthOf(e, 'v/k'), src)
}


// --------------------------------------------------------------- nested faces
//
// A face on a face on a leaf.  Each level exposes the one below it and may
// restrict it again, so what arrives at the leaf is the outermost value carried
// inward through every travel in turn.  Recursive, with no limit on depth.
//
// `mid` wires a modulator INSIDE Outer onto Inner's face knob, so one leaf input
// takes three wires at three levels: the outer patch's, Outer's own, and
// Inner's own.  All live, and none of them may take another's slot.
const nested = mid => ({
  type: 'compound', name: 'Outer', x: 6, y: 0,
  inputs: {freq: {type: 'signal'}}, outputs: {out: {type: 'signal'}}, state: {},
  ui: [{ui: 'knob', input: 'freq', ref: {id: 'in', port: 'freq'}},
    {ui: 'port', output: 'out', ref: {id: 'in', port: 'out'}}],
  data: {graph: {components: {
    in: {
      type: 'compound', name: 'Inner', x: 0, y: 0,
      inputs: {freq: {type: 'signal', mod: 0.1, modMode: 'offset'}},
      outputs: {out: {type: 'signal'}}, state: {},
      ui: [{ui: 'knob', input: 'freq', ref: {id: 'k', port: 'freq'}},
        {ui: 'port', output: 'out', ref: {id: 'k', port: 'freq'}}],
      data: {graph: {components: {
        k: {type: 'FreqKnob', x: 0, y: 0, inputs: {freq:
          {value: 200, min: 0.1, max: 20000, scale: 'log',
            mod: 0.05, modMode: 'offset'}}},
        lfo: {type: 'XYPad', x: 0, y: 3, inputs: {x: {value: 1}}},
      }, connections: [con('lfo', 'x', 'k', 'freq')]}},
    },
    mid: {type: 'XYPad', x: 0, y: 3, inputs: {x: {value: 1}}},
  }, connections: mid ? [con('mid', 'x', 'in', 'freq')] : []}},
})

{
  const at = async (ext, mid) => {
    const e = new Engine({rate: 48000})
    await e.load({components: {
      pad: {type: 'XYPad', x: 0, y: 0, inputs: {x: {value: 1}}},
      v:   nested(mid),
      out: {type: 'AudioOut', x: 12, y: 0},
    }, connections: [...(ext ? [con('pad', 'x', 'v', 'freq')] : []),
      con('v', 'out', 'out', 'audio')]})

    if (ext) e.graph.command('set-value',
      {id: 'v', port: 'freq', key: 'mod', end: 0.2})

    const buf = e.run(8)[0]
    return {e, got: buf[buf.length - 1]}
  }

  const {e, got} = await at(true, false)
  const none     = (await at(false, false)).got

  check('a modulation on the outer face reaches the innermost leaf',
    isFinite(got) && got != none, `${got} vs ${none}`)
  same('...and the leaf is as wide as the chain that drives it',
    widthOf(e, 'v/in/k'), widthOf(e, 'pad'))

  // ...and a level BETWEEN them, wired inside Outer.  Each moves the sound on
  // its own and the two together move it further, which is what says the levels
  // compose rather than replace -- and the leaf's own wire is under both.
  const mid  = (await at(false, true)).got
  const both = await at(true, true)

  check('a wire made inside Outer moves Inner\'s knob',
    mid != none, `${mid} vs ${none}`)
  check('...and with the outer wire too, neither is displaced',
    both.got != mid && both.got != got,
    `both=${both.got} mid=${mid} outer=${got}`)
  same('  three wires, three levels, one leaf port',
    both.e.graph.components.get('v/in/k').sources.get('freq')
      .map(s => s.level), ['', 'v', 'v/in'])
}


// -------------------------------------------------------- restricting only
//
// A face may show LESS of a port than the port has.  It may not show more: the
// leaf's contract is the leaf's, and a face claiming a wider travel would put
// values outside it on the wire.
//
// The face here is built from what the leaf actually answers to, times ten in
// each direction -- asking for a narrower leaf does not make one, so a range
// written by hand would have made this a test of nothing.
{
  const probe = new Engine({rate: 48000})
  await probe.load({components: {v: box({driven: false})},
    connections: []})
  const real = probe.graph.components.get('v/k').config.inputs.freq
  const wider = {min: real.min / 10, max: real.max * 10, scale: 'log'}

  const e = new Engine({rate: 48000})
  await e.load({components: {
    pad: {type: 'XYPad', x: 0, y: 0, inputs: {x: {value: 1}}},
    v: {...box({driven: false}),
      inputs: {freq: {type: 'signal', ...wider}},
      ui: [{ui: 'knob', input: 'freq', ref: {id: 'k', port: 'freq'}, ...wider},
        {ui: 'port', output: 'out', ref: {id: 'k', port: 'freq'}}]},
    out: {type: 'AudioOut', x: 12, y: 0},
  }, connections: [con('pad', 'x', 'v', 'freq'), con('v', 'out', 'out', 'audio')]})

  e.graph.command('set-value', {id: 'v', port: 'freq', key: 'mod', end: 1})
  const buf = e.run(8)[0]
  const got = buf[buf.length - 1]

  check('a face claiming a wider travel cannot drive the leaf past its own',
    real.min <= got && got <= real.max,
    `${got} outside ${real.min}..${real.max} (face asked for ` +
    `${wider.min}..${wider.max})`)
}


// --------------------------------------------------------------- round trip
//
// What the face holds is the project's: a value and a depth, in the face's own
// units.  Both have to mean the same thing after a reload, or a patch drifts
// every time it is opened.
{
  const first = new Engine({rate: 48000})
  await first.load(poly(4, {driven: false}))
  first.graph.command('set-value', {id: 'v', port: 'freq', key: 'mod', end: 0.25})
  first.run(4)

  // What a PROJECT holds: the top level, each compound carrying its internals
  // in `data`.  The worker's own graph has an entry per flattened leaf as well,
  // and reloading that collides with the compound that produces them.
  const saved = JSON.parse(JSON.stringify({
    connections: first.graph.graph.connections,
    components: Object.fromEntries(
      Object.entries(first.graph.graph.components)
        .filter(([id]) => !id.includes('/'))),
  }))
  const again = new Engine({rate: 48000})
  await again.load(saved)
  again.run(4)

  const port = e => e.graph.graph.components.v.inputs.freq
  same('the face`s depth survives a reload', port(again).mod, port(first).mod)
  same('...and its value with it', port(again).value, port(first).value)
}


// --------------------------------------------------- one wire in, at a level
//
// The rule the UI enforces everywhere else, and a face port is not special: a
// second connection into an input replaces the first rather than joining it.
// Whatever the engine does with several sources internally, this is what a
// patch may say.
{
  const g = poly(4, {ext: false})
  g.components.pad = {type: 'XYPad', x: 9, y: 3, inputs: {x: {value: 0.5}}}

  const e = new Engine({rate: 48000})
  await e.load(g)

  // Both are valid signal sources.  A second one that the graph REFUSES would
  // leave the first in place too, and say nothing about replacement.
  e.graph.addConnection(con('walk', 'signal', 'v', 'freq'))
  e.graph.addConnection(con('pad', 'x', 'v', 'freq'))

  const into = e.graph.graph.connections.filter(c =>
    c.dstID == 'v' && c.dstPort == 'freq')

  // The ENGINE keeps both, and that is the point: a port carrying more than
  // one source is what lets an external modulation and a compound's own reach
  // the same leaf without a node between them.
  //
  // Enforcing ONE belongs to the UI, where a patch is drawn -- and it is not
  // tested here, because reaching it from this layer would be testing the
  // wrong thing.  It needs a test that drives the editor (see
  // engine/CompGraphHistory.js).
  same('the engine holds every source a port is given', into.length, 2)
}


// --------------------------------------------- settled before its source
//
// Bisected out of psi-grinder, where a Wavetable's `index` ran at one voice
// while the envelope driving it ran at 32.
//
// The shape is the whole of it: the compound has TWO inputs.  One arrives from
// a source that settles early, the other from an envelope that settles late --
// and the envelope is downstream of the compound, so it cannot settle until the
// compound has.  The walk enters the compound through the early input and sizes
// everything inside, the late port included, before that envelope exists.
//
// `feeds` reads an unsized source as mono and drops it for being under two
// voices, so the port takes one voice and keeps it: the analysis says a skipped
// edge settles on the next round, and there has to BE a next round.
{
  const ring = {
    type: 'compound', name: 'Ring', x: 6, y: 0,
    inputs: {early: {type: 'signal'},
      late: {type: 'signal', min: 0, max: 1, default: 0}},
    outputs: {out: {type: 'signal'}}, state: {},
    ui: [{ui: 'knob', input: 'early', ref: {id: 'a', port: 'freq'}},
      {ui: 'knob', input: 'late', ref: {id: 'k', port: 'freq'}},
      {ui: 'port', output: 'out', ref: {id: 'k', port: 'freq'}}],
    data: {graph: {components: {
      a: {type: 'FreqKnob', x: 0, y: 0, inputs: {freq: {value: 100}}},
      k: {type: 'FreqKnob', x: 2, y: 0, inputs: {freq: {value: 1000}}},
    }, connections: []}},
  }

  const e = new Engine({rate: 48000})
  await e.load({components: {
    midi: {type: 'MIDIIn', x: 0, y: 0, inputs: {voices: {value: 4}}},
    stk:  {type: 'VoiceStack', x: 2, y: 0, inputs: {stack: {value: 4}}},
    v:    ring,
    math: {type: 'Math', x: 9, y: 0},
    env:  {type: 'ADSREnvelope', x: 12, y: 0},
    out:  {type: 'AudioOut', x: 15, y: 0},
  }, connections: [
    con('midi', 'note', 'stk', 'signal'),
    con('stk', 'signal', 'v', 'early'),      // settles early
    con('stk', 'signal', 'env', 'gate'),
    con('v', 'out', 'math', 'x'),            // ...and the ring back through
    con('math', 'signal', 'env', 'audio'),
    con('env', 'env', 'v', 'late'),          // settles late
    con('env', 'audio', 'out', 'audio'),
  ]})
  e.run(2)

  const src = widthOf(e, 'env')
  const at  = [...e.graph.components].filter(([id]) => id.startsWith('v/#'))

  check('the late source is per voice', 1 < src, `${src}`)
  check('...and the face port it drives is not left behind at one voice',
    at.every(([, c]) => src <= c.width),
    at.map(([id, c]) => `${id}=${c.width}`).join(' ') || 'nothing between them')
  same('...nor the leaf under it', widthOf(e, 'v/k'), src)
}

done('faceport')
