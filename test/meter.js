// What a Console's strip meters read.  A strip meters what it SENDS into the
// sum -- post fader, pan and mute -- not what arrives at its input, and the
// only place that signal exists is inside the mix loop, a sample at a time
// (see algo/MixPan.js, and the `meter` flag Console constructs it with).
//
// With one strip connected and the master at unity, the strip's meter and the
// master's are two readings of the same signal, so every move has to leave
// them agreeing: that is what pins the strip meter to the output.  Metering the
// input instead reads the same whatever the fader does.
//
//   node test/meter.js       (regenerate test/.work first: test/build.sh)
import {installGlobals, Engine} from './harness.js'

await installGlobals()

const STRIPS = 32   // Console's fixed strip count; the master's meter follows

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(44)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

const con = (srcID, srcPort, dstID, dstPort) =>
  ({srcID, srcPort, dstID, dstPort})

const e = new Engine()
await e.load({
  components: {
    midi: {type: 'MIDIIn', x: 0, y: 0},
    ph:   {type: 'PhaseGen', x: 4, y: 0},
    // A hard square is |1| at every sample, so its RMS is 1 over any block --
    // a sine's is not, and the block-to-block wobble swamps what is measured
    // here
    ws:   {type: 'Waveshaper', x: 8, y: 0,
      inputs: {mode: {value: 'square'}, smooth: {value: 0}}},
    mix:  {type: 'Console', x: 12, y: 0, data: {strips: 1, labels: []}},

    // The console has to reach an output: a graph that leads nowhere is not in
    // a voice pool a note ever activates, and every meter reads zero
    vsum: {type: 'VoiceSum', x: 16, y: 0},
    out:  {type: 'AudioOut', x: 20, y: 0},
  },
  connections: [
    con('midi', 'freq', 'ph', 'freq'),
    con('ph', 'phase', 'ws', 'phase'),
    con('ws', 'signal', 'mix', 'audio0'),
    con('mix', 'audio', 'vsum', 'audio'),
    con('vsum', 'audio', 'out', 'audio'),
  ],
})

const comp   = e.graph.components.get('mix').comp
const strip  = () => [...comp.levels[0]]
const master = () => [...comp.levels[STRIPS]]

// A meter rises at once and falls with its release (250ms, see algo/meter.js),
// so settling a level DOWN is what takes the time, not settling it up
const settle = (blocks = 150) => e.run(blocks)

// Below the meter's own -60dB floor there is nothing left to draw
const QUIET = 1e-3

const close = (a, b, tol = 0.02) =>
  Math.abs(a - b) <= tol * Math.max(Math.abs(a), Math.abs(b), 1e-9)

const fmt = l => `[${l.map(v => v.toFixed(4)).join(' ')}]`

const agrees = name => {
  const s = strip(), m = master()
  check(name, close(s[0], m[0]) && close(s[1], m[1]),
    `${fmt(s)} vs ${fmt(m)}`)
  return s
}

console.log('a Console strip meters its output')

e.run(4, {0: x => x.noteOn(60)})
settle()
const unity = agrees('unity: the strip reads what the master does')
check('...and it is not silence', 0.01 < unity[0], unity[0].toFixed(4))

// The regression this exists for: metering the input, the fader moves and the
// meter does not
e.setValue('mix', 'gain0', -6.0206)   // half the amplitude
settle()
const half = agrees('the fader takes the meter down with it')
check('...by exactly what it asks for', close(half[0], unity[0] / 2),
  `${half[0].toFixed(4)} vs ${(unity[0] / 2).toFixed(4)}`)

// Pan is part of what a strip sends, so a hard-left strip lights one channel
e.setValue('mix', 'gain0', 0)
e.setValue('mix', 'pan0', -1)
settle(700)
const left = agrees('hard left keeps the left channel')
check('...and empties the right', left[1] < QUIET, left[1].toExponential(2))
check('...while the left is unchanged', close(left[0], unity[0]),
  `${left[0].toFixed(4)} vs ${unity[0].toFixed(4)}`)

// Mute reaches the meter through the same smoothed gain
e.setValue('mix', 'pan0', 0)
e.setValue('mix', 'enable0', 0)
settle(700)
const muted = agrees('mute empties it')
check('...to nothing at all', muted[0] < QUIET, muted[0].toExponential(2))

// ...and the input is still there the whole time, which is what the meter used
// to be reading
e.setValue('mix', 'enable0', 1)
settle()
const back = agrees('unmuting brings it back')
check('...to where it started', close(back[0], unity[0]),
  `${back[0].toFixed(4)} vs ${unity[0].toFixed(4)}`)

// A level that is only what the last block held is a 4% sample of the signal:
// the UI sees 2.7ms of every 67ms, and a kick lands in the gap more often than
// not.  So what a hit leaves behind has to outlive that gap -- with no release
// this reads zero, which is a meter missing beats (see algo/meter.js).
e.setValue('mix', 'enable0', 0)
e.run(8)   // the gain smoother lands in ~4 blocks: the strip is silent now
const stopped = strip()[0]
e.run(25)  // ...and the UI next looks 67ms later
const later = strip()[0]

check('a hit that has stopped is still there a publish later',
  0.5 * stopped < later, `${later.toFixed(4)} of ${stopped.toFixed(4)}`)
check('...and the strip and master fall together',
  close(later, master()[0]), `${later.toFixed(4)} vs ${master()[0].toFixed(4)}`)


// The plan is walked back from the sinks (BufferEngine.compile), so a Meter
// with its output left empty -- a TAP, which is what a meter invites -- used to
// be no part of it and read zero, silently.  Metered against an in-line copy of
// the same signal rather than an absolute figure: what a pool of four voices
// with one sounding reads is a separate question (see docs/help-bugs).
console.log('\na Meter runs whether or not its output is wired')

const tapped = new Engine()
await tapped.load({
  components: {
    midi: {type: 'MIDIIn', x: 0, y: 0},
    ph:   {type: 'PhaseGen', x: 4, y: 0},
    ws:   {type: 'Waveshaper', x: 8, y: 0,
      inputs: {mode: {value: 'square'}, smooth: {value: 0}}},
    tap:  {type: 'Meter', x: 12, y: 4},   // output goes nowhere
    ins:  {type: 'Meter', x: 12, y: 0},   // ...the same signal, in-line
    vsum: {type: 'VoiceSum', x: 16, y: 0},
    out:  {type: 'AudioOut', x: 20, y: 0},
  },
  connections: [
    con('midi', 'freq', 'ph', 'freq'),
    con('ph', 'phase', 'ws', 'phase'),
    con('ws', 'signal', 'tap', 'audio'),
    con('ws', 'signal', 'ins', 'audio'),
    con('ins', 'audio', 'vsum', 'audio'),
    con('vsum', 'audio', 'out', 'audio'),
  ],
})

const ladder = id => [...tapped.graph.components.get(id).comp.levels].slice(0, 2)

tapped.run(4, {0: x => x.noteOn(60)})
tapped.run(150)

const tapLvl = ladder('tap'), insLvl = ladder('ins')
check('a tap reads what an in-line Meter does',
  close(tapLvl[0], insLvl[0]) && close(tapLvl[1], insLvl[1]),
  `${fmt(tapLvl)} vs ${fmt(insLvl)}`)
check('...and it is not silence', QUIET < tapLvl[0], tapLvl[0].toFixed(4))

console.log(failed ? `\nmeter: ${failed} FAILED` : '\nmeter ok')
process.exit(failed ? 1 : 0)
