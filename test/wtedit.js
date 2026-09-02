// A frame edited while it PLAYS.
//
// A component playing a document reads the band-limited pyramid and not the
// descriptions, and building a whole one is an FFT per level per frame -- so it
// rides a committed edit, which leaves a drag silent until it is released.  A
// preview pushes the one frame it changed and the audio side splices it into the
// pyramid it is already playing (see engine/MediaResolve.frameLevelOp and
// audio/Wavetable.onEdit).
//
// Worth its own test because there are two ways to get that wrong and neither
// looks like a failure from the inside: a splice the reader's cached Farrow
// banks hide, which leaves the drag silent after all, and a splice that lands
// somewhere a full rebuild would not, which makes a drag sound unlike its own
// release.
//
//   node test/wtedit.js       (regenerate test/.work first: test/build.sh)
import {installGlobals, Engine, WORK} from './harness.js'
import {join} from 'path'

await installGlobals()

const {frameLevelOp} = await import(join(WORK, 'engine/MediaResolve.js'))
const {docSamples}   = await import(join(WORK, 'engine/wtWave.js'))
const {RAW_SIZE}     = await import(join(WORK, 'engine/frameDoc.js'))
const {default: WaveTable} = await import(join(WORK, 'algo/WaveTable.js'))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

const dB = (a, b) => {
  let err = 0, peak = 0

  for (let ch = 0; ch < a.length; ch++)
    for (let i = 0; i < a[ch].length; i++) {
      err  = Math.max(err, Math.abs(a[ch][i] - b[ch][i]))
      peak = Math.max(peak, Math.abs(b[ch][i]))
    }

  return peak ? 20 * Math.log10(err / peak) : -Infinity
}

// ...which is -Infinity where the two are the same samples, and here they
// legitimately are: a splice and a full rebuild put the same numbers into the
// same pyramid, and past the crossfade the reads are the same code (see
// test/frames.js)
const say = d => d == -Infinity ? 'identical' : `${d.toFixed(1)} dB`

// The tail of a run, past the crossfade a table SWAP costs: a full push replaces
// the table and fades 10ms into it, and a splice does neither, so only what both
// paths have settled into can be compared (see Wavetable.onEdit).
const tail = out => out.map(ch => ch.subarray(ch.length >> 1))


const con = (srcID, srcPort, dstID, dstPort) =>
  ({srcID, srcPort, dstID, dstPort})

// Four frames, one of which is edited.  The oscillator sits at index 1/3 -- ON
// frame 1, so the read is that frame alone and the check is not diluted by the
// three around it.
const eq   = src => ({kind: 'equation', src})
const DOC  = {frames: [eq('x'), eq('sin(tau*(x+1)/2)'), eq('x*x'), eq('-x')]}
const EDIT = eq('tanh(4*x)')

const edited = () =>
  ({frames: DOC.frames.map((f, i) => i == 1 ? EDIT : f)})


// A copy per run: the drag's patch lands on the config, and the config would
// otherwise be holding the very array the document is described by -- which
// leaves every run after it pushing a document that has already been edited.
// That is a worthless oracle, and it passes.
const graph = doc => ({
  components: {
    midi: {type: 'MIDIIn', x: 0, y: 0},
    ph:   {type: 'PhaseGen', x: 4, y: 0},
    wt:   {type: 'Wavetable', x: 8, y: 0,
      data: {frames: doc.frames.map(f => ({...f})), frame: 1},
      inputs: {index: {value: 1 / 3}, smooth: {value: 1}}},
    vsum: {type: 'VoiceSum', x: 14, y: 0},
    out:  {type: 'AudioOut', x: 18, y: 0},
  },
  connections: [
    con('midi', 'freq', 'ph', 'freq'), con('midi', 'gate', 'ph', 'gate'),
    con('midi', 'gate', 'wt', 'gate'), con('ph', 'phase', 'wt', 'phase'),
    con('wt', 'signal', 'vsum', 'audio'), con('vsum', 'audio', 'out', 'audio'),
  ],
})


// What MediaResolve pushes for a whole document
const levelOps = doc => {
  const wt = new WaveTable(docSamples(doc, RAW_SIZE), RAW_SIZE)
  return [['set', ['data', '_levels'], wt.levels],
    ['set', ['data', '_size'], wt.size]]
}


// One run: the document pushed and a note held, then `ops` applied partway --
// and `late` a few blocks after that, which is far enough ahead of the tail for
// a crossfade to be over before it is read
async function play(ops, late = null, blocks = 60) {
  const e = new Engine()
  await e.load(graph(DOC))

  return e.run(blocks, {
    0: x => {x.edit('wt', levelOps(DOC)); x.noteOn(48)},
    [blocks >> 2]: ops && (x => x.edit('wt', ops)),
    [(blocks >> 2) + 6]: late && (x => x.edit('wt', late)),
  })
}


// The gesture: the frame's description and its levels, in ONE edit.  Two would
// swap the table between them, and a swap crossfades off the fast read path --
// for 10ms after every mouse move, which is the whole drag.
const dragOps = () => [
  ['set', ['data', 'frames', 1], EDIT],
  frameLevelOp(EDIT, 1, 4),
]

const held    = await play(null)
const dragged = await play(dragOps())
const rebuilt = await play(levelOps(edited()))

check('the pyramid plays', 0.1 < Math.max(...held[0].map(Math.abs)),
  `peak ${Math.max(...held[0].map(Math.abs)).toFixed(3)}`)

// The point of the whole thing: the drag is HEARD.  Loudly -- a sine against a
// hard tanh is most of the waveform, and anything near the noise floor here
// would mean the splice reached the pyramid and not the reader.
const moved = dB(tail(dragged), tail(held))
check('a frame spliced in changes the sound', -12 < moved, say(moved))

// ...and it is the same sound the commit gives.  Both runs left the phase where
// they found it, so the tails line up sample for sample; what is left is f32
// against f32 over the same pyramid.
const same = dB(tail(dragged), tail(rebuilt))
check('...and it is what a full rebuild plays', same < -100, say(same))

// A stale index or a foreign frame size is refused rather than half-written, so
// what plays is what was playing -- the full pyramid is behind either of them
{
  const off  = await play([frameLevelOp(EDIT, 9, 4)])
  const d    = dB(tail(off), tail(held))
  check('a splice off the end leaves the table alone', d < -100, say(d))

  const small = ['set', ['data', '_frame'],
    {index: 1, levels: WaveTable.frameLevels(new Float32Array(256), 256)}]
  const d2 = dB(tail(await play([small])), tail(held))
  check('...as does one of another size', d2 < -100, say(d2))
}

// Anything else changing afterwards leaves the spliced frame playing: which
// frame is SELECTED is a data edit like any other, and it arrives with the
// `_frame` the drag left behind -- so a splice that went by contents rather than
// by identity would keep re-applying it, and one that fell through to the swap
// would fade the table out from under the gesture.
{
  const after = await play(dragOps(), [['set', ['data', 'frame'], 2]])
  const d     = dB(tail(after), tail(dragged))
  check('a later edit leaves the spliced frame playing', d < -100, say(d))
}


console.log(failed ? `\n${failed} check(s) failed` : '\nwtedit ok')
process.exit(failed ? 1 : 0)
