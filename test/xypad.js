// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The XY Pad component.  What each check is really guarding:
//
//  - Both axes are a WIRE from port to output, negatives included.  A pad that
//    coloured what it was handed would be a pad nobody could trust to place a
//    value.
//  - The gate is a level and reaches the output as one, since what it is FOR
//    is the things that take a gate.
//
// There was a `bipolar` port that put a floor at zero on both axes.  It is
// gone: it existed so a pad could be aimed one way or both ways at a knob it
// could not see, and a pad reads the range of what its output lands on now (see
// ui/portDests.js, docs/Port_Metadata.md).
//
//   test/build.sh && node test/xypad.js
import {join} from 'path'
import {installGlobals, Engine, WORK} from './lib/harness.js'
import {finite} from './lib/measure.js'
import {cond as check, same, done} from './lib/check.js'

await installGlobals()

const RATE = 48000
const con = (srcID, srcPort, dstID, dstPort) =>
  ({srcID, srcPort, dstID, dstPort})

const near = (a, b, tol = 1e-5) => Math.abs(a - b) < tol


// One pad, read off the bus.  Each output in turn, since AudioOut takes one
// thing and what is being checked is that all three carry what they should.
async function pad(ins, port = 'x') {
  const e = new Engine({rate: RATE})

  await e.load({
    components: {
      p: {type: 'XYPad', x: 0, y: 0, inputs: Object.fromEntries(
        Object.entries(ins).map(([k, v]) => [k, {value: v}]))},
      out: {type: 'AudioOut', x: 4, y: 0},
    },
    connections: [con('p', port, 'out', 'audio')],
  })

  const out = e.run(20)[0]
  return out[out.length - 1]
}


console.log('\nthe axes are a wire')
{
  // Negatives included, which is what the floor used to cut.  The port declares
  // -1..1 and the port is what bounds an axis: a value set on one is clamped
  // when it lands and a wired one by the raw scaler, so there is nothing left
  // for this component to enforce (see BufferEngine._buildScaler).
  for (const v of [-1, -0.5, 0, 0.25, 1]) {
    const got = await pad({x: v})
    check(near(got, v), `x at ${v} arrives unchanged`, `${got}`)
  }

  const y = await pad({x: 0, y: 0.75}, 'y')
  check(near(y, 0.75), 'and y is its own axis', `${y}`)
}


console.log('\nand nothing on it but those')
{
  const {configFor} = await import(join(WORK, 'engine/faces.js'))
  const cfg = configFor('XYPad')

  same('three ports in, three out',
    [Object.keys(cfg.inputs), Object.keys(cfg.outputs)],
    [['x', 'y', 'gate'], ['x', 'y', 'gate']])

  // The pad element binds all three, and there is no button left for a switch
  // that no longer exists
  const els = cfg.ui.filter(u => u.ui != 'port')
  same('one element, binding all three',
    els.map(u => [u.ui, u.input, ...(u.more || []).map(m => m.input)]),
    [['xypad', 'x', 'y', 'gate']])
}


console.log('\nthe gate')
{
  const down = await pad({gate: 1}, 'gate')
  const up   = await pad({gate: 0}, 'gate')

  check(near(down, 1), 'held, the gate output is 1', `${down}`)
  check(near(up, 0), '...and 0 when it is not', `${up}`)

  // Held for the WHOLE block, not just its first sample: what reads a gate
  // reads it per sample, and a one-sample spike is not a note
  const e = new Engine({rate: RATE})
  await e.load({
    components: {
      p:   {type: 'XYPad', x: 0, y: 0, inputs: {gate: {value: 1}}},
      out: {type: 'AudioOut', x: 4, y: 0},
    },
    connections: [con('p', 'gate', 'out', 'audio')],
  })

  const buf = e.run(4)[0]
  let flat  = true
  for (let i = 0; i < buf.length; i++) if (!near(buf[i], 1)) flat = false

  check(flat && finite([buf]), '...and it is the whole block',
    `${buf.length} samples`)
}


done('xypad')
