// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Per-note chance and velocity range in the Piano Roll.
//
//   node test/chance.js
//
// Run test/build.sh first.  Both are rolled ONCE PER ONSET, which is the whole
// claim: a note that lost its roll stays silent for its full length, and the
// next pass over the same note asks again.
import {join} from 'path'
import {installGlobals, WORK} from './lib/harness.js'
import {check, done} from './lib/check.js'

const GATE = 0, FREQ = 1, VEL = 2, PRES = 3   // note lanes (engine/note.js)

await installGlobals()

const {default: PianoRoll} = await import(join(WORK, 'audio/PianoRoll.js'))
const {default: seedSource} = await import(join(WORK, 'algo/seed.js'))

// The engine hands every component a seed of its own from one source (see
// AudioProcessor); a test that skipped it would give every roll the same
// stream and could not tell a spread from a constant.
const nextSeed = seedSource(12345)
const roll = () => {
  const r = new PianoRoll({voices: [{}], nextSeed})
  r.reset()
  return r
}

// One voice, one bar, one note filling it
const config = (note = {}) => ({
  data: {
    banks: [{notes: [{t: 0, dur: 4, note: 60, vel: 0.5, ...note}],
      play: {from: 0, bars: 1}}],
    bank: 0,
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

  // One voice's note bundle: four lanes, as engine/portTypes/note.js shapes it
  const outputs = {note: [Array.from({length: 4}, () => new Float32Array(N))]}

  const ctx = {
    voices: [{}], beat: 0, bps,
    grooveOut: new Float32Array(N),
    update() {}, sendMsg() {},
  }

  roll.process(inputs, outputs, ctx)

  let up = 0, vel = 0
  for (let s = 0; s < N; s++) {
    if (outputs.note[0][GATE][s]) {up++; vel = outputs.note[0][VEL][s]}
  }

  return {up, vel}
}


console.log('\nchance')

// A note that cannot lose plays; one that cannot win never does
for (const [label, chance, wantGate] of
  [['chance 1 always sounds', 1, true], ['chance 0 never sounds', 0, false]]) {

  let anyUp = false
  for (let i = 0; i < 20; i++) {
    const r = roll()
    r.onEdit(config({chance}))
    if (run(r, 0.1).up) anyUp = true
  }

  check(label, anyUp == wantGate, `gate ${anyUp ? 'up' : 'down'}`)
}


// ...and one in between is neither always nor never, over enough passes
let hits = 0
for (let i = 0; i < 200; i++) {
  const r = roll()
  r.onEdit(config({chance: 0.5}))
  if (run(r, 0.1).up) hits++
}
check('chance 0.5 lands in between', 20 < hits && hits < 180, `${hits}/200`)


console.log('\nvelocity range')

// No range: exactly what the note says, every time
const flat = new Set()
for (let i = 0; i < 20; i++) {
  const r = roll()
  r.onEdit(config({range: 0}))
  flat.add(+run(r, 0.1).vel.toFixed(4))
}
check('no range is the note\'s own velocity', flat.size == 1 && flat.has(0.5),
  [...flat].join(' '))

// With one: spread, and never outside 0..1
const seen = new Set()
let inRange = true
for (let i = 0; i < 200; i++) {
  const r = roll()
  r.onEdit(config({vel: 0.5, range: 0.4}))
  const v = run(r, 0.1).vel
  if (v < 0 || 1 < v) inRange = false
  seen.add(+v.toFixed(3))
}
check('a range spreads the velocity', 10 < seen.size, `${seen.size} values`)
check('...and never leaves 0..1', inRange)

// A range that would push past the ends is clamped, not wrapped
let clamped = true
for (let i = 0; i < 200; i++) {
  const r = roll()
  r.onEdit(config({vel: 1, range: 1}))
  const v = run(r, 0.1).vel
  if (v < 0 || 1 < v) clamped = false
}
check('a range at the ceiling clamps', clamped)


console.log('\nthe stream')

// What `ctx.nextSeed` buys: a roll of its own, not one shared orbit.  Two rolls
// asking the same question must not answer it the same way (see algo/seed.js).
const stream = () => Array.from({length: 24}, () => {
  const r = roll()
  r.onEdit(config({chance: 0.5}))
  return run(r, 0.1).up ? 1 : 0
}).join('')

const a = stream()
const b = stream()

check('two rolls do not share one orbit', a != b, `${a} vs ${b}`)

// ...and the stream IS a stream: the same seed replays it exactly
const seeded = () => {
  const src = seedSource(999)
  return Array.from({length: 24}, () => {
    const x = new PianoRoll({voices: [{}], nextSeed: src})
    x.reset()
    x.onEdit(config({chance: 0.5}))
    return run(x, 0.1).up ? 1 : 0
  }).join('')
}
check('the same seed replays exactly', seeded() == seeded(), seeded())


done('chance')
