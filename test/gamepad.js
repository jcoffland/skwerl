// The gamepad: the handler that reads one, and the component that wires one in.
//
// What each check is really guarding:
//
//  - LEARN takes the biggest mover, not the first.  A joystick is two axes and
//    there is no moving one of them alone, so binding whatever crosses the line
//    first binds one of the pair at random -- which is the whole reason the
//    window exists.  A button press has to beat stick crosstalk for the same
//    reason, and drift has to bind nothing at all.
//  - The deadzone is PER AXIS, because the two axes drive two unrelated things
//    here.  Read radially -- the usual way, and right for a stick that aims or
//    steers -- a stick pushed hard right and a touch up leaves that touch in,
//    and a `rel` mapping integrates it all day.
//  - A mapping's MODE decides how a position becomes a 0..1, and `rel` is what
//    lets a spring-return stick leave a knob where it was put.
//  - A Gamepad In is a WIRE: what CtrlMap pushes into a port is what leaves on
//    the matching output, and it goes to the pad the component asks for.
//
//   test/build.sh && node test/gamepad.js
import {join} from 'path'
import {installGlobals, Engine, WORK} from './lib/harness.js'
import {cond as check, done} from './lib/check.js'

await installGlobals()

const {default: GamepadHandler} = await import(join(WORK, 'engine/GamepadHandler.js'))
const {default: CtrlMap}        = await import(join(WORK, 'engine/CtrlMap.js'))

const near = (a, b, tol = 1e-4) => Math.abs(a - b) < tol

// The clock the learn window is measured on, ours to advance
let now = 0
Object.defineProperty(globalThis, 'performance',
  {value: {now: () => now}, configurable: true})

// Whatever the current test has plugged in
let pads = []
Object.defineProperty(globalThis, 'navigator',
  {value: {getGamepads: () => pads}, configurable: true})

const DEV = 'Test Pad (Vendor: 0000 Product: 0000)'

const plug = (axes = [0, 0, 0, 0], buttons = new Array(17).fill(0)) => {
  pads = [{id: DEV, index: 0, mapping: 'standard', axes,
    buttons: buttons.map(value => ({value}))}]
}


// Arm a learn, run it over a sequence of pad states, and say what it bound.
// One poll a state, then the clock past the window and one more -- the last
// poll is what decides, so a caller says only what was moved and when.
async function learn(states, ms = 400) {
  const h = new GamepadHandler
  let got = 'pending'

  plug()
  h.poll()                                  // a baseline of everything at rest
  h.learn(() => {}, m => got = m?.id ?? null)

  for (const s of states) {
    plug(s.axes, s.buttons)
    h.poll()
    now += 20
  }

  now += ms
  plug()
  h.poll()

  return got
}


console.log('\nthe deadzone is per axis')
{
  const h = new GamepadHandler

  const rest = h.deadzone([0.09, -0.07, 0, 0])
  check(!rest[0] && !rest[1], 'a stick at rest is exactly zero',
    `${rest[0]}, ${rest[1]}`)

  // The one that matters: held hard over on x, the rest offset left on y is
  // nothing at all.  Read radially it would survive nearly whole, and a `rel`
  // mapping on y would creep the entire time x was held.
  const held = h.deadzone([0.95, 0.1, 0, 0])
  check(0.9 < held[0], 'the held axis comes through', `${held[0]}`)
  check(!held[1], '...and the other is silent', `${held[1]}`)

  check(near(h.deadzone([-0.95, 0, 0, 0])[0], -held[0]),
    'and it is symmetric', '')

  const edge = h.deadzone([1, 0, 0, 0])
  check(near(edge[0], 1), 'full over is still full over', `${edge[0]}`)
}


console.log('\nlearn takes the biggest mover, not the first')
{
  // x crosses the line first and alone; y is then swept much further.  Binding
  // the first thing to move would bind x -- which is the bug this is for.
  const got = await learn([
    {axes: [0.4, 0.05, 0, 0]},
    {axes: [0.4, 0.95, 0, 0]},
  ])

  check(got == `${DEV}-ax-1`, 'the furthest axis wins', `${got}`)
}


console.log('\n...and a button beats stick crosstalk')
{
  const buttons = new Array(17).fill(0)
  buttons[3] = 1                                          // Y, pressed

  const got = await learn([{axes: [0.35, 0.35, 0, 0], buttons}])
  check(got == `${DEV}-btn-3`, 'the button wins', `${got}`)
}


console.log('\n...and drift binds nothing')
{
  // Just outside the deadzone and nowhere near the threshold, wobbling for
  // long enough that a window would have closed several times over
  const states = []
  for (let i = 0; i < 30; i++)
    states.push({axes: [0.2 + (i % 2) * 0.02, 0, 0, 0]})

  const got = await learn(states, 2000)
  check(got == 'pending', 'nothing was bound', `${got}`)
}


console.log('\na mapping mode is how a position becomes a value')
{
  const h = new GamepadHandler
  const id = `${DEV}-ax-0`

  const drive = (mode, values, sens) => {
    let out = 0
    const m = h.map({id, mode}, v => out = v)
    if (sens != undefined) m.sens = sens
    for (const v of values) m.update(v)
    m.unmap()
    return out
  }

  check(near(drive('bi', [0]), 0.5), 'bipolar puts an axis centre at half',
    `${drive('bi', [0])}`)
  check(near(drive('bi', [1]), 1), '...and full over at the top', '')
  check(near(drive('abs', [0.75]), 0.75), 'absolute is the position itself', '')

  // Held over, a relative mapping keeps climbing; let go, it stays put -- which
  // is the whole point of it on a stick that springs back
  const climbed = drive('rel', new Array(20).fill(1), 0.01)
  check(near(climbed, 0.2), 'relative integrates the deflection', `${climbed}`)

  const held = drive('rel', [...new Array(20).fill(1), ...new Array(50).fill(0)],
    0.01)
  check(near(held, 0.2), '...and stays where it was left', `${held}`)
}


console.log('\na Gamepad In is a wire')
{
  const e = new Engine({rate: 48000})

  await e.load({
    components: {
      g: {type: 'GamepadIn', x: 0, y: 0, inputs: {rx: {value: -0.6}}},
      out: {type: 'AudioOut', x: 4, y: 0},
    },
    connections: [{srcID: 'g', srcPort: 'rx', dstID: 'out', dstPort: 'audio'}],
  })

  const buf = e.run(20)[0]
  check(near(buf[buf.length - 1], -0.6), 'a port value reaches its output',
    `${buf[buf.length - 1]}`)
}


console.log('\n...driven by slot, and by the standard name')
{
  const sent = []
  const map  = Object.create(CtrlMap.prototype)

  map.engine = {sendMsg: (type, index, value) => sent.push([index, value])}
  map.pads   = [{inputs: {pad: {value: 2}, rx: {_index: 7}}}]

  map._drivePad(`${DEV}-ax-2`, 0.5, 1)          // slot 1 is pad 2, axis 2 is rx
  check(sent.length == 1 && sent[0][0] == 7 && sent[0][1] == 0.5,
    'the named port is driven', JSON.stringify(sent))

  map._drivePad(`${DEV}-ax-2`, 0.9, 0)          // ...and pad 1 is not this one
  check(sent.length == 1, 'another slot is not', JSON.stringify(sent))
}


done('gamepad')
