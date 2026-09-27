// One strip of the drum demo muted, rendered, and subtracted from the mix --
// the expensive half of drums.js's audibility check (see the comment there for
// what it is guarding).  Run through lib/pool.js, one of these per worker.
//
// The worker reads the project itself rather than being sent it; only the
// reference mix comes across, because that is the one thing it cannot rebuild
// without doing the very render we are trying not to repeat.
import {parentPort, workerData} from 'worker_threads'
import {readFileSync} from 'fs'
import {dirname, join} from 'path'
import {fileURLToPath} from 'url'
import {installGlobals, Engine, WORK} from './harness.js'
import {loudness, loudestAt} from './measure.js'

const ROOT  = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const BLOCK = 128
const RATE  = 48000

await installGlobals()

const {default: libraries, expandRefs} =
  await import(join(WORK, 'engine/Libraries.js'))
const {upgradeProject} = await import(join(WORK, 'engine/upgrade.js'))

for (const f of ['default', 'drums'])
  libraries.add(JSON.parse(
    readFileSync(join(ROOT, `media/libraries/${f}.skwerl-lib`), 'utf8')))

const {out}  = workerData.setup
const proj   = JSON.parse(readFileSync(join(ROOT, 'drum-demo.skwerl'), 'utf8'))

// As the app loads it, and as drums.js renders the reference mix
upgradeProject(proj, proj.length)
const secs   = proj.length * 4 * 60 / proj.bpm
const blocks = Math.ceil(secs * RATE / BLOCK)

const results = []

for (const job of workerData.jobs) {
  const g = {components: JSON.parse(JSON.stringify(proj.components)),
             connections: proj.connections}

  if (job.nochoke)
    // The choke is a WIRE, not a description of one: pull that one connection
    // and the two renders have to differ (see drums.js)
    g.connections = proj.connections.filter(
      c => !(c.dstID == 'ohat' && c.dstPort == 'mute'))

  // `enable`, not the fader: a fader at its floor is still -60 dB of the part
  else g.components.mix.inputs[`enable${job.at}`].value = 0

  expandRefs({data: {graph: g}})

  const e = new Engine({rate: RATE, nVoices: 4, bpm: proj.bpm})
  e.song(proj.length * 4, false, 4)
  await e.load(g)

  const without = e.run(blocks)

  if (job.nochoke) {
    let worst = 0
    for (let i = 0; i < out[0].length; i++)
      worst = Math.max(worst, Math.abs(out[0][i] - without[0][i]))

    results.push({...job, worst})
    continue
  }

  const diff = out.map((ch, i) => {
    const d = new Float32Array(ch.length)
    for (let j = 0; j < ch.length; j++) d[j] = ch[j] - without[i][j]
    return d
  })

  // The part's OWN loudest 200ms: over four bars the kick swamps everything,
  // and a crash that plays once reads as nothing either way
  const at = loudestAt(diff)
  results.push({...job, level: loudness(diff, at) - loudness(out, at)})
}

parentPort.postMessage(results)
