// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A port's BASE as a signal: where its modulation departs from, driven from
// outside instead of set on the knob (see AudioComponent.connectBase).
//
// The same arithmetic a compound's face port gets to: the knob outside becomes
// the leaf's base and the leaf's own wire stays its modulator.  A face port
// needs no base of its own to do it -- it is a LAYER on the leaf's port, folded
// where the port is read (see BufferEngine._fold) -- so the second half of this
// file checks the behaviour and never the machinery.
//
//   node test/base.js
//
// Run test/build.sh first.
import {installGlobals, Engine} from './lib/harness.js'
import {check, done} from './lib/check.js'

await installGlobals()

const con = (srcID, srcPort, dstID, dstPort) =>
  ({srcID, srcPort, dstID, dstPort})

const near = (a, b, tol = 2e-3) => Math.abs(a - b) < tol

// An XY Pad's `x`, because it is the plainest port there is: linear -1..1, and
// the output IS the port's value, so what comes out is arithmetic anyone can
// check.  A base of 0.5 is the middle of that travel, which is 0.
//
// The base is a POSITION, 0..1 of the port's travel -- not its units (see
// AudioComponent.connectBase).
async function run({base, mod, modMode, value, src}) {
  const comps = {
    // Another pad as the base source: its `x` output is a SIGNAL carrying
    // whatever its port holds, which is what a base has to be (a scalar is one
    // number a block -- see connectBase)
    b:   {type: 'XYPad', x: 0, y: 0, inputs: {x: {value: base}}},
    m:   {type: 'Constant', x: 0, y: 2, inputs: {value: {value: src ?? 0}}},
    g:   {type: 'XYPad', x: 3, y: 0, inputs: {x: {value, mod, modMode}}},
    out: {type: 'AudioOut', x: 8, y: 0},
  }

  const cons = [con('g', 'x', 'out', 'audio')]
  if (src != undefined) cons.push(con('m', 'value', 'g', 'x'))

  const e = new Engine({rate: 48000})
  await e.load({components: comps, connections: cons})

  // The base is wired by hand: nothing declares one yet, which is the point --
  // the plumbing is in and the proxy that will use it is not
  const g = e.graph.components.get('g')
  const b = e.graph.components.get('b')
  g.connectBase('x', {con: con('b', 'x', 'g', 'x'),
    outBuf: b.outputs.x, outCfg: b.config.outputs.x})
  e.graph.bufEngine.invalidate()

  const buf = e.run(8)[0]
  return buf[buf.length - 1]
}


console.log('a base with nothing wired to the port')
{
  // No modulation to depart from it, so the port simply IS its base -- and the
  // value set on the knob is not consulted at all
  const mid = await run({base: 0.5, value: 0.9})
  check('the port takes the base', near(mid, 0), `${mid}`)

  const up = await run({base: 0.75, value: 0.9})
  check('...and follows it', near(up, 0.5), `${up}`)
}


console.log('\nand with a modulator as well')
{
  // offset: base + signal * depth, along the port's travel
  const at = await run({base: 0.5, mod: 0.25, modMode: 'offset',
    value: 0.9, src: 0})
  check('a signal of 0 leaves the base alone', near(at, 0), `${at}`)

  const top = await run({base: 0.5, mod: 0.25, modMode: 'offset',
    value: 0.9, src: 1})
  check('a full signal offsets from it', near(top, 0.5), `${top}`)

  const bot = await run({base: 0.5, mod: 0.25, modMode: 'offset',
    value: 0.9, src: -1})
  check('...and both ways', near(bot, -0.5), `${bot}`)

  // The knob's own value is what the base REPLACED, so moving it changes
  // nothing: that is the whole point of the base being a signal
  const same = await run({base: 0.5, mod: 0.25, modMode: 'offset',
    value: 0.1, src: 1})
  check('the value set on the knob is not consulted', near(same, 0.5),
    `${same}`)
}


console.log('\nand raw takes the wire, base or no base')
{
  const raw = await run({base: 0.5, modMode: 'raw', value: 0.9, src: 0.6})
  check('the wire is the value', near(raw, 0.6), `${raw}`)
}


console.log('\na face port over a leaf the compound drives itself')
{
  // The bug this exists for: a compound whose face exposes a port its own
  // internals modulate.  The face port used to BE that leaf port, so the
  // internal modulation showed there, and an external wire resolved onto the
  // leaf -- displacing what the compound had wired inside itself.
  const box = () => ({
    type: 'compound', name: 'Voice', x: 3, y: 0,
    inputs: {cut: {type: 'signal'}}, outputs: {out: {type: 'signal'}},
    state: {},
    ui: [{ui: 'knob', input: 'cut', ref: {id: 'p', port: 'x'}},
      {ui: 'port', output: 'out', ref: {id: 'p', port: 'x'}}],
    data: {graph: {components: {
      // `p.x` is the proxied port: linear -1..1, and its output IS its value
      p:   {type: 'XYPad', x: 0, y: 0,
        inputs: {x: {value: 0, mod: 0.25, modMode: 'offset'}}},
      lfo: {type: 'XYPad', x: 0, y: 2, inputs: {x: {value: 1}}},
    }, connections: [{srcID: 'lfo', srcPort: 'x',
      dstID: 'p', dstPort: 'x'}]}},
  })

  const e = new Engine({rate: 48000})
  await e.load({components: {v: box(), out: {type: 'AudioOut', x: 8, y: 0}},
    connections: [con('v', 'out', 'out', 'audio')]})

  const face = e.graph.graph.components.v
  const leaf = e.graph.components.get('v/p').config.inputs.x

  // The knob is a NUMBER until something modulates it: what it holds is written
  // onto the leaf, and there is no layer over it (see AudioGraph._seedFace)
  check('the face port is not layered over the leaf yet',
    !e.graph.components.get('v/p').layered('x', face.inputs.cut))
  check('  and is not the leaf\'s port', face.inputs.cut !== leaf)
  check('  so the internal modulation is not on it',
    face.inputs.cut.mod == undefined, `${face.inputs.cut.mod}`)
  check('  while the leaf keeps it', leaf.mod == 0.25, `${leaf.mod}`)

  // The internal wire still feeds it -- an lfo at 1 offsetting 0.25 of a -1..1
  // travel from a knob at 0, so 0.5
  const heard = () => {
    const buf = e.run(8)[0]
    return buf[buf.length - 1]
  }
  const was = heard()
  check('and the compound still sounds as it was wired',
    Math.abs(was - 0.5) < 2e-3, `${was}`)

  // Now an external wire onto the face knob.  It moves the KNOB, and the
  // internal modulation goes on departing from wherever that leaves it.
  e.graph.command('add-comp', {id: 'a', config:
    {type: 'XYPad', x: 0, y: 6, inputs: {x: {value: 1}}}})
  e.graph.command('set-value',
    {id: 'v', port: 'cut', key: 'mod', end: 0.5})
  e.graph.command('add-con', con('a', 'x', 'v', 'cut'))

  // knob 0 + external 1 x 0.5 = 1.0 of travel (clamped), then the lfo's +0.25
  // on top of that, which is the top of a -1..1 travel
  const now = heard()
  check('an external one moves the knob under it',
    Math.abs(now - 1) < 2e-3, `${now}`)
  check('  which is when the knob becomes a layer over the leaf',
    e.graph.components.get('v/p').layered('x', e.graph.graph.components.v
      .inputs.cut))
  check('  without displacing the inner wire',
    e.graph.components.get('v/p').sourceAt('x')?.con.srcID == 'v/lfo',
    `${e.graph.components.get('v/p').sourceAt('x')?.con.srcID}`)

  // ...and taking it away leaves the compound as it was
  e.graph.command('del-con', con('a', 'x', 'v', 'cut'))
  const after = heard()
  check('and removing it gives the knob back',
    Math.abs(after - 0.5) < 2e-3, `${after}`)
  check('  the layer going with the wire',
    !e.graph.components.get('v/p').layered('x', e.graph.graph.components.v
      .inputs.cut))
  check('  and the compound keeping its own depth', leaf.mod == 0.25,
    `${leaf.mod}`)
}


console.log('\na base carries the voices of whatever drives it')
{
  // A layer is an INPUT, and the domain analysis reads it as one: the knob in
  // front of a port may be driven per voice, and a leaf sized mono would read
  // one voice of it and leave every other at the bottom of its range.  It is an
  // ordinary tagged edge now, so the connection walk is the whole of it (see
  // VoiceDomains.adjacency).
  const box = () => ({
    type: 'compound', name: 'Box', x: 4, y: 0,
    inputs: {cut: {mod: 0.2, modMode: 'offset'}, gate: {type: 'signal'}},
    outputs: {out: {type: 'signal'}}, state: {},
    ui: [{ui: 'knob', input: 'cut', ref: {id: 'k', port: 'freq'}},
      {ui: 'port', input: 'gate', ref: {id: 'e', port: 'gate'}},
      {ui: 'port', output: 'out', ref: {id: 'k', port: 'freq'}}],
    data: {graph: {components: {
      k: {type: 'FreqKnob', x: 0, y: 0, inputs: {freq: {value: 1000}}},
      e: {type: 'ADSREnvelope', x: 0, y: 2, inputs: {attack: {value: 2}}},
    }, connections: []}},
  })

  // One envelope per voice into the face knob, two notes started apart
  const e = new Engine({rate: 48000, nVoices: 4})
  await e.load({components: {
    mi:  {type: 'MIDIIn', x: 0, y: 0, inputs: {voices: {value: 4}}},
    env: {type: 'ADSREnvelope', x: 2, y: 0, inputs: {attack: {value: 2}}},
    v:   box(),
    out: {type: 'AudioOut', x: 10, y: 0},
  }, connections: [con('mi', 'note', 'env', 'gate'),
    con('mi', 'note', 'v', 'gate'), con('env', 'env', 'v', 'cut'),
    con('v', 'out', 'out', 'audio')]})

  e.noteOn(40)
  e.run(20)
  e.noteOn(64)
  e.run(4)

  const leaf = e.graph.components.get('v/k')
  const at   = vo => leaf.inputs.freq[vo]?.[0]

  check('the leaf runs the modulator\'s voices', 1 < leaf.width, `${leaf.width}`)
  check('  so each voice is where its own envelope put it',
    at(0) > at(1) && at(1) > 1000,
    `${at(0)?.toFixed(1)} and ${at(1)?.toFixed(1)}`)
}


done('base')
