// Voice domains: who runs per-voice, and who runs once.
//
//   node test/voices.js
//
// Run test/build.sh first.  These are the properties the mono-by-default change
// was made for -- a keyboard must not reach a patch that never asked for it,
// and a collapse must actually narrow what follows it.
import {installGlobals, Engine, WORK, summarize} from './harness.js'
import {basic, poly} from './graphs.js'

await installGlobals()

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(44)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

const load = async graph => {
  const e = new Engine()
  await e.load(graph)
  return e
}

const poolOf = (e, id) => e.graph.components.get(id).pool
const active = pool => pool.voices.filter(v => v.active).length


// A patch with no note source is mono, whatever the keyboard is doing.  This is
// the psi-test failure: two keys used to allocate two voices, every component
// replicated into them, and an Audio Out seeing signal there marked them live
// for good -- so the patch got louder and stayed that way.
{
  const a = await load(basic())
  const b = await load(basic())

  const outA = a.run(60)
  const outB = b.run(60,
    {5: e => {e.noteOn(60); e.noteOn(64)}, 40: e => e.noteOff(60)})

  const sa = summarize(outA), sb = summarize(outB)
  check('no note source: MIDI keys change nothing', sa.sum === sb.sum,
    `${sa.peak[0].toFixed(4)} vs ${sb.peak[0].toFixed(4)}`)

  // The pool still allocates -- notes are delivered to it whether or not the
  // project asked for any.  What changed is that nothing runs there.
  check('...and everything stays in the mono domain',
    [...b.graph.components.keys()].every(id => poolOf(b, id) === b.ctx.mono))
}


// With a MIDI In the same keys do reach the patch, and stop at the collapse.
{
  const e = await load(poly())
  e.run(5)
  e.noteOn(60); e.noteOn(64); e.noteOn(67)
  e.run(20)

  check('MIDI In roots the global pool', poolOf(e, 'midi') === e.ctx.pool)
  check('...and taints downstream of itself',
    poolOf(e, 'ph') === e.ctx.pool && poolOf(e, 'env') === e.ctx.pool &&
    poolOf(e, 'flt') === e.ctx.pool)

  // Three notes, three voices -- the first lands on voice 0, which is the kept
  // one, so the count is three and not four.
  check('three keys, three voices', active(e.ctx.pool) === 3,
    `${active(e.ctx.pool)} active`)

  // The point of a collapse: the shared effect tail runs once, not per voice.
  check('Voice Sum is in the poly domain', poolOf(e, 'vsum') === e.ctx.pool)
  check('...and everything after it is mono',
    poolOf(e, 'dly') === e.ctx.mono && poolOf(e, 'out') === e.ctx.mono)
  check('...where exactly one voice runs', active(e.ctx.mono) === 1,
    `${active(e.ctx.mono)} active`)

  // Releasing has to let go.  Nothing downstream of the collapse can mark a
  // voice live any more, so the envelope is what holds it through its release.
  e.noteOff(60); e.noteOff(64); e.noteOff(67)
  e.run(40)
  check('...but not before the release has run',
    1 < active(e.ctx.pool), `${active(e.ctx.pool)} active`)

  e.run(120)   // past the 0.2s release and the 50ms grace
  check('released keys give their voices back, leaving the kept one',
    active(e.ctx.pool) === 1, `${active(e.ctx.pool)} active`)
}


// A note source has to keep its voices to itself.  Two independent patches in
// one project must not multiply each other.
{
  const graph = poly()
  Object.assign(graph.components, {
    hz2:  {type: 'FreqKnob', x: 0, y: 20, inputs: {freq: {value: 110}}},
    ph2:  {type: 'PhaseGen', x: 2, y: 20},
    ws2:  {type: 'Waveshaper', x: 4, y: 20, inputs: {mode: {value: 'sine'}}},
    out2: {type: 'AudioOut', x: 8, y: 20},
  })
  graph.connections.push(
    {srcID: 'hz2', srcPort: 'freq', dstID: 'ph2', dstPort: 'freq'},
    {srcID: 'ph2', srcPort: 'phase', dstID: 'ws2', dstPort: 'phase'},
    {srcID: 'ws2', srcPort: 'signal', dstID: 'out2', dstPort: 'audio'})

  const e = await load(graph)
  check('an unrelated patch alongside a MIDI one stays mono',
    poolOf(e, 'ph2') === e.ctx.mono && poolOf(e, 'out2') === e.ctx.mono)
}

console.log(failed ? `\n${failed} check(s) failed` : '\nvoice domains ok')
process.exit(failed ? 1 : 0)
