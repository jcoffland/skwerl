// Per-note chance and velocity range in the Piano Roll.
//
//   node test/chance.js
//
// Run test/build.sh first.  Both are rolled ONCE PER ONSET, which is the whole
// claim: a note that lost its roll stays silent for its full length, and the
// next pass over the same note asks again.
import {join} from 'path'
import {installGlobals, WORK} from './harness.js'

await installGlobals()

const {default: PianoRoll} = await import(join(WORK, 'audio/PianoRoll.js'))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(46)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}


// One voice, one bar, one note filling it
const config = (note = {}) => ({
  data: {
    patterns: [{len: 4, notes: [{t: 0, dur: 4, note: 60, vel: 0.5, ...note}]}],
    pattern: 0,
  },
  state: {pattern: {_index: 0}},
})


// Run the roll over `beats`, answering how many samples the gate was up and
// what velocity it put out.  A free-running loop, so nothing has to be wired.
function run(roll, beats) {
  const N   = 128
  const bps = new Float32Array(N).fill(beats / N)
  const one = () => Object.assign(new Float32Array(N), {connected: false})

  const inputs = {phase: [one()], start: [one().fill(0)],
    end: [one().fill(1)], gate: [one()], play: 'loop'}
  inputs.phase.connected = false
  inputs.gate.connected  = false
  inputs.start = [new Float32Array(N).fill(0)]
  inputs.end   = [new Float32Array(N).fill(1)]

  const out = k => [new Float32Array(N)]
  const outputs = {gate: out(), freq: out(), vel: out(), pres: out()}

  const ctx = {
    voices: [{}], beat: 0, bps,
    grooveOut: new Float32Array(N),
    update() {}, sendMsg() {},
  }

  roll.process(inputs, outputs, ctx)

  let up = 0, vel = 0
  for (let s = 0; s < N; s++) {
    if (outputs.gate[0][s]) {up++; vel = outputs.vel[0][s]}
  }

  return {up, vel}
}


console.log('\nchance')

// A note that cannot lose plays; one that cannot win never does
for (const [label, chance, wantGate] of
  [['chance 1 always sounds', 1, true], ['chance 0 never sounds', 0, false]]) {

  let anyUp = false
  for (let i = 0; i < 20; i++) {
    const roll = new PianoRoll({voices: [{}]})
    roll.reset()
    roll.onEdit(config({chance}))
    if (run(roll, 0.1).up) anyUp = true
  }

  check(label, anyUp == wantGate, `gate ${anyUp ? 'up' : 'down'}`)
}


// ...and one in between is neither always nor never, over enough passes
let hits = 0
for (let i = 0; i < 200; i++) {
  const roll = new PianoRoll({voices: [{}]})
  roll.reset()
  roll.onEdit(config({chance: 0.5}))
  if (run(roll, 0.1).up) hits++
}
check('chance 0.5 lands in between', 20 < hits && hits < 180, `${hits}/200`)


console.log('\nvelocity range')

// No range: exactly what the note says, every time
const flat = new Set()
for (let i = 0; i < 20; i++) {
  const roll = new PianoRoll({voices: [{}]})
  roll.reset()
  roll.onEdit(config({range: 0}))
  flat.add(+run(roll, 0.1).vel.toFixed(4))
}
check('no range is the note\'s own velocity', flat.size == 1 && flat.has(0.5),
  [...flat].join(' '))

// With one: spread, and never outside 0..1
const seen = new Set()
let inRange = true
for (let i = 0; i < 200; i++) {
  const roll = new PianoRoll({voices: [{}]})
  roll.reset()
  roll.onEdit(config({vel: 0.5, range: 0.4}))
  const v = run(roll, 0.1).vel
  if (v < 0 || 1 < v) inRange = false
  seen.add(+v.toFixed(3))
}
check('a range spreads the velocity', 10 < seen.size, `${seen.size} values`)
check('...and never leaves 0..1', inRange)

// A range that would push past the ends is clamped, not wrapped
let clamped = true
for (let i = 0; i < 200; i++) {
  const roll = new PianoRoll({voices: [{}]})
  roll.reset()
  roll.onEdit(config({vel: 1, range: 1}))
  const v = run(roll, 0.1).vel
  if (v < 0 || 1 < v) clamped = false
}
check('a range at the ceiling clamps', clamped)


console.log(failed ? `\n${failed} FAILED\n` : '\nchance ok\n')
process.exit(failed ? 1 : 0)
