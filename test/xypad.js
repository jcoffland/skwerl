// The XY Pad component.  What each check is really guarding:
//
//  - Both axes are a WIRE from port to output.  A pad that coloured what it
//    was handed would be a pad nobody could trust to place a value.
//  - `bipolar` is a RANGE and not a mapping: the number under the pointer is
//    what leaves, in both modes.  Rescaling would move every value on the
//    surface the moment the switch was touched, which is not what a switch
//    that says "how far does this reach" should do.
//  - ...but a unipolar pad must not leave anything negative on its output,
//    whether a bipolar session left it there or a wire drove it there.
//  - The gate is a level and reaches the output as one, since what it is FOR
//    is the things that take a gate.
//
//   test/build.sh && node test/xypad.js
import {installGlobals, Engine} from './harness.js'
import {finite} from './measure.js'

await installGlobals()

const RATE = 48000
const con  = (srcID, srcPort, dstID, dstPort) => ({srcID, srcPort, dstID, dstPort})

let fails = 0
const check = (ok, what, detail = '') => {
  if (!ok) fails++
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}${detail ? '   ' + detail : ''}`)
}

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
  for (const v of [0, 0.25, 1]) {
    const got = await pad({x: v, bipolar: 0})
    check(near(got, v), `x at ${v} arrives`, `${got}`)
  }

  const y = await pad({x: 0, y: 0.75, bipolar: 0}, 'y')
  check(near(y, 0.75), 'and y is its own axis', `${y}`)
}


console.log('\nbipolar is a range, not a mapping')
{
  // The SAME value on the port either way.  A pad that rescaled would read
  // 0.5 here and 0 there, and every value already placed would move.
  const off = await pad({x: 0.5, bipolar: 0})
  const on  = await pad({x: 0.5, bipolar: 1})
  check(near(off, on), 'a value does not move when the switch does',
    `${off} / ${on}`)

  const neg = await pad({x: -0.5, bipolar: 1})
  check(near(neg, -0.5), 'bipolar reaches below zero', `${neg}`)

  const cut = await pad({x: -0.5, bipolar: 0})
  check(near(cut, 0), '...and unipolar does not', `${cut}`)

  const top = await pad({x: 1, bipolar: 1})
  check(near(top, 1), 'the top is the same in both', `${top}`)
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


console.log(fails ? `\n${fails} FAILED` : '\nall ok')
process.exit(fails ? 1 : 0)
