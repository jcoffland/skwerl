// A growing component's rules: how much of its face shows, how big it is, and
// what wiring or unwiring a strip does to the count (see src/engine/grow.js).
//
//   node test/grow.js
import {growShown, growCount, growSize, growIndex, growOn, shrinkOff, growDim}
  from '../src/engine/grow.js'

let failed = 0

const check = (label, got, want) => {
  const ok = JSON.stringify(got) == JSON.stringify(want)
  if (!ok) failed++
  console.log(`  ${label.padEnd(48)} ${ok ? 'ok' : 'FAILED'} ` +
    JSON.stringify(got))
  if (!ok) console.log(`  ${''.padEnd(48)} wanted ${JSON.stringify(want)}`)
}


// A console, as src/audio/Console.js declares itself: one cell per strip, plus
// the master's own
const con = (strips = 1) => ({
  width: 1 + strips, height: 5,
  grow: {count: 'strips', port: 'audio', max: 4, x: 1, base: 1},
  data: {strips},
})

const el = (i, spare) => ({ui: spare ? 'port' : 'fader', grow: i, spare})


console.log('the count')
check('starts at what the data says', growCount(con(1)), 1)
check('clamped to the maximum', growCount(con(99)), 4)
check('never none', growCount(con(0)), 1)
check('a component that does not grow has none', growCount({}), 0)

console.log('\nwhat shows')
check('an element with no strip always does',
  growShown(con(2), {ui: 'knob'}), true)
check('strip 0 of two', growShown(con(2), el(0)), true)
check('strip 1 of two', growShown(con(2), el(1)), true)
check('strip 2 of two does not', growShown(con(2), el(2)), false)
check('but its spare port does, which is how it is reached',
  growShown(con(2), el(2, true)), true)
check('and no spare past the maximum',
  growShown(con(4), el(4, true)), false)

console.log('\nwhat is greyed')
const wired = new Set(['audio0', 'audio2'])

check('a channel with a wire is not', growDim(con(3), el(0), wired), false)
check('one with nothing feeding it is', growDim(con(3), el(1), wired), true)
check('another wired one is not', growDim(con(3), el(2), wired), false)
check('its port stays as it was', growDim(con(3), el(1, true), wired), false)
check('the master is not a channel',
  growDim(con(3), {ui: 'fader'}, wired), false)
check('nothing is wired yet', growDim(con(3), el(0), undefined), true)
check('a component that does not grow never greys',
  growDim({}, el(0), wired), false)

console.log('\nthe footprint')
check('one cell per strip, over the base', growSize(con(3), 3),
  {width: 4, height: 5})
check('the other axis is left alone', growSize(con(1), 1),
  {width: 2, height: 5})

console.log('\nwhich strip a port belongs to')
check('audio2', growIndex(con(), 'audio2'), 2)
check('audio0', growIndex(con(), 'audio0'), 0)
check('a port of another kind', growIndex(con(), 'gain2'), -1)
check('not a strip port at all', growIndex(con(), 'freq'), -1)
check('the bare name a strip`s are built on', growIndex(con(), 'audio'), -1)

console.log('\nwiring')
check('the spare grows it', growOn(con(1), 'audio1'), 2)
check('one already there does not', growOn(con(2), 'audio0'), 0)
check('nor does one past the spare', growOn(con(1), 'audio3'), 0)
check('nor a port of another kind', growOn(con(1), 'gain1'), 0)
check('and not past the maximum', growOn(con(4), 'audio4'), 0)

console.log('\nunwiring')
const cons = (...ports) => ports.map(p => ({dstID: 'c', dstPort: p}))

check('the last strip goes',
  shrinkOff(con(3), cons('audio0', 'audio1'), 'c'), 2)
check('one in the middle does not',
  shrinkOff(con(3), cons('audio0', 'audio2'), 'c'), 0)
check('the last one leaves a strip behind',
  shrinkOff(con(2), cons(), 'c'), 1)
check('another component`s wires are not counted',
  shrinkOff(con(3), [{dstID: 'other', dstPort: 'audio2'}], 'c'), 1)
check('nothing to do when it is already that small',
  shrinkOff(con(1), cons('audio0'), 'c'), 0)

console.log(failed ? `\ngrow: ${failed} FAILED` : '\ngrow ok')
process.exit(failed ? 1 : 0)
