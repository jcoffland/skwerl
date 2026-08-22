// A growing component's rules: how much of its face shows, how big it is, and
// what wiring or unwiring a strip does to the count (see src/engine/grow.js).
//
//   node test/grow.js
import {growShown, growCount, growSize, growIndex, growOn, shrinkOff, growDim,
  growEl, growSpare} from '../src/engine/grow.js'
import Automation from '../src/audio/Automation.js'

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
const wired = {in: new Set(['audio0', 'audio2']), out: new Set()}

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


// Moving a wire is a disconnect and a connect in one gesture, and the shrink
// runs after both.  What it is handed has to be the wiring the gesture leaves
// behind -- the grid's own list is a round-trip behind it, so ConnectGridAction
// names the wire going and the wire made (see Grid.shrink).
console.log('\nmoving a wire, not just cutting one')
{
  // Strips 0 and 3 wired, the wire on 3 dragged onto the spare
  const was  = cons('audio0', 'audio3')
  const gone = was[1]
  const made = {dstID: 'c', dstPort: 'audio4'}
  const left = was.filter(c => c != gone)

  check('blind to the wire just made, it collapses what the move revealed',
    shrinkOff(con(4), left, 'c'), 1)
  check('told about it, there is nothing to give back',
    shrinkOff(con(4), [...left, made], 'c'), 0)
  check('and a move to a lower strip still gives the rest back',
    shrinkOff(con(4), [...left, {dstID: 'c', dstPort: 'audio1'}], 'c'), 2)
}


// An Automation, which grows on a wired OUTPUT: the same rules, read off the
// other end of the wire
console.log('\ngrowing on an output')
// As src/audio/Automation.js declares itself: half a cell per lane so two share
// a row, a width the grip owns, and a port on each lane that waits at the bottom
// of the last one while it is the spare.  Mirrored rather than imported so the
// machinery is tested on its own; `the real thing` below is what keeps the two
// from drifting apart.
const LANE = 0.5, PAD = 0.03, DOT = 0.12

const aut = (lanes = 1) => ({
  width: 6, height: Math.ceil(lanes * LANE),
  grow: {count: 'lanes', port: 'out', side: 'output', max: 4, y: LANE},
  data: {lanes},
})

const lanePort = i => ({
  ui: 'port', output: `out${i}`, grow: i, spare: true, units: 'cells',
  t: i * LANE + (LANE - DOT) / 2, spareUI: {t: i * LANE - PAD - DOT},
  ...(i == 1 ? {soloUI: {t: 1 - PAD - DOT}} : {}),
})

const laneCurve = i => ({
  ui: 'curve', grow: i, t: i * LANE + PAD, h: LANE - 2 * PAD,
  soloUI: {h: 1 - 2 * PAD},
})

const outs = (...ports) => ports.map(p => ({srcID: 'a', srcPort: p}))

check('the spare grows it', growOn(aut(1), 'out1'), 2)
check('one already there does not', growOn(aut(2), 'out0'), 0)

// The spare's port is the next lane's, so it cannot be drawn on that lane --
// there isn't one.  It waits at the bottom of the last lane there IS, which is
// inside the box; on its own lane it would be half a cell below it, where the
// component clips it.
console.log('\nwhere the spare waits')
check('a lane`s own port is on its own lane',
  growEl(aut(3), lanePort(1)).t, 0.69)
check('the spare is at the bottom of the last lane',
  growEl(aut(3), lanePort(3)).t, 1.35)
check('...which is inside the box',
  growEl(aut(3), lanePort(3)).t < aut(3).height, true)
check('and it moves onto its own lane once that exists',
  growEl(aut(4), lanePort(3)).t, 1.69)
check('a strip that is not the spare is untouched',
  growSpare(aut(3), lanePort(1)), false)

// Two lanes to a row, so the one lane there is has a whole row to itself and
// fills it -- and the spare waiting on it waits at the bottom of the row, not
// halfway down it
console.log('\nthe only lane there is')
check('it fills the row', growEl(aut(1), laneCurve(0)).h, 0.94)
check('...and half of one as soon as there are two',
  growEl(aut(2), laneCurve(0)).h, 0.44)
check('the spare waits at the bottom of the row',
  growEl(aut(1), lanePort(1)).t, 0.85)
check('...which is where it waits once two lanes share that row',
  growEl(aut(2), lanePort(2)).t, 0.85)
check('lane 0`s own port does not move for it',
  growEl(aut(1), lanePort(0)).t, 0.19)
check('an element with no spare geometry is itself',
  growEl(aut(3), {ui: 'port', grow: 3, t: 9}).t, 9)
check('a wired output is not greyed',
  growDim(aut(2), {ui: 'curve', grow: 0},
    {in: new Set(), out: new Set(['out0'])}), false)
check('an unwired one is',
  growDim(aut(2), {ui: 'curve', grow: 1},
    {in: new Set(), out: new Set(['out0'])}), true)
check('the input side is not what it reads',
  growDim(aut(2), {ui: 'curve', grow: 0},
    {in: new Set(['out0']), out: new Set()}), true)
check('unwiring the last lane gives it back',
  shrinkOff(aut(3), outs('out0', 'out1'), 'a'), 2)
check('a wire into it is not a lane',
  shrinkOff(aut(3), [{dstID: 'a', dstPort: 'out2'}], 'a'), 1)
check('two lanes to a row, downwards', growSize(aut(3), 3),
  {width: 6, height: 2})
check('one lane still takes a whole row', growSize(aut(1), 1),
  {width: 6, height: 1})
check('...and so does the second', growSize(aut(2), 2), {width: 6, height: 1})
check('a resized width survives growing', growSize(
  {...aut(3), width: 11}, 3), {width: 11, height: 2})


// What the component actually declares, so the stand-in above cannot drift from
// it without something saying so
console.log('\nthe real thing')
{
  const cfg  = Automation.config
  const port = i => cfg.ui.find(e => e.ui == 'port'  && e.grow == i)
  const curve = i => cfg.ui.find(e => e.ui == 'curve' && e.grow == i)
  const lanes = n => ({...cfg, data: {...cfg.data, lanes: n}})

  check('half a cell per lane', cfg.grow.y, LANE)
  check('as tall as its lanes need', [1, 2, 3, 16].map(
    n => growSize(cfg, n).height), [1, 1, 2, 8])
  check('...and no taller than that', cfg.resize.maxY,
    Math.ceil(cfg.grow.max * LANE))
  check('a lane`s port is where the mirror says',
    port(1).t, lanePort(1).t)
  check('...and its spare, and its solo',
    [port(1).spareUI.t, port(1).soloUI.t],
    [lanePort(1).spareUI.t, lanePort(1).soloUI.t])
  check('one lane fills the row it is given',
    growEl(lanes(1), curve(0)).h, 0.94)
  check('...and two share it', growEl(lanes(2), curve(0)).h, 0.44)
  check('every lane is drawn inside the box', [1, 3, 16].every(n =>
    growEl(lanes(n), curve(n - 1)).t + growEl(lanes(n), curve(n - 1)).h <=
      growSize(cfg, n).height), true)
}

console.log(failed ? `\ngrow: ${failed} FAILED` : '\ngrow ok')
process.exit(failed ? 1 : 0)
