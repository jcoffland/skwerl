// The .skwerl container.  A project with nothing extra stays the JSON text it
// has always been; one carrying media becomes a zip holding that same JSON.
//
// What this pins down is that reading does not have to be told which it got:
// every project ever written is plain text with no marker saying so, so the
// only thing that can distinguish them is the zip's own magic -- and a reader
// that guesses wrong either throws on a parse or hands back a project with the
// media silently missing.
//
//   node test/project.js
import {packProject, unpackProject} from '../src/engine/projectFile.js'
import {partsOf, isPart, partName}  from '../src/engine/projectParts.js'

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

const PROJECT = {
  project: 'test', bpm: 140,
  components: {samp: {type: 'Sampler', data: {src: 'user:sample/.part-a.wav'}}},
  connections: [],
}

const json = JSON.stringify(PROJECT, null, 2)


// --- Nothing extra ----------------------------------------------------------
const plain = await packProject(json)
check('a project with no media is the string it was',
  plain === json, typeof plain)

const back = await unpackProject(plain)
check('...and reads back as itself',
  JSON.stringify(back.project) == JSON.stringify(PROJECT) && !back.parts.size)

// What every project written so far looks like arriving from a file
const asBytes = new TextEncoder().encode(json)
const fromFile = await unpackProject(asBytes.buffer)
check('...whether it arrives as text or as bytes',
  JSON.stringify(fromFile.project) == JSON.stringify(PROJECT))


// --- Carrying media ---------------------------------------------------------
// Bytes that are not text and do not compress, so a container that mangled
// them or a reader that decoded them as text would both show up here
const audio = new Uint8Array(64 * 1024)
for (let i = 0; i < audio.length; i++) audio[i] = (i * 2654435761) & 0xff

const parts = new Map([['a.wav', new Blob([audio])],
  ['b.wav', new Blob([new Uint8Array([1, 2, 3])])]])

const packed = await packProject(json, parts)
check('a project with media is a zip', packed instanceof Blob,
  `${packed.size} bytes`)

const head = new Uint8Array(await packed.slice(0, 4).arrayBuffer())
check('...with the magic that says so',
  head[0] == 0x50 && head[1] == 0x4b && head[2] == 3 && head[3] == 4)

const out = await unpackProject(packed)
check('...holding the same project',
  JSON.stringify(out.project) == JSON.stringify(PROJECT))

check('...and every part that went in', out.parts.size == 2 &&
  out.parts.has('a.wav') && out.parts.has('b.wav'),
  [...out.parts.keys()].join())

const got = new Uint8Array(await out.parts.get('a.wav').arrayBuffer())
let same  = got.length == audio.length
for (let i = 0; i < audio.length && same; i++) same = got[i] == audio[i]

check('...byte for byte', same, `${got.length} of ${audio.length}`)

const small = new Uint8Array(await out.parts.get('b.wav').arrayBuffer())
check('...including one too small to compress',
  small.length == 3 && small[0] == 1 && small[2] == 3)

// --- Which media a project owns ---------------------------------------------
// A referenced library sample is not carried; a recording the project itself
// holds is.  Getting this wrong either bloats every save with the whole sample
// library, or drops the one file that could not be recovered.
check('a part is told from an ordinary sample',
  isPart('user:sample/.part-samp-1-0.wav') &&
  !isPart('user:sample/kick.wav') && !isPart('disk:sample/kick.wav'))

const made = partName('a/b')
check('...and a generated name is one', isPart(`user:sample/${made}`), made)

const graph = {components: {
  a: {type: 'Sampler', data: {src: 'user:sample/.part-a.wav'}},
  b: {type: 'Sampler', data: {src: 'disk:sample/kick.wav'}},
  c: {type: 'Compound', data: {graph: {components: {
    d: {type: 'Sampler', data: {src: 'user:sample/.part-d.wav'}},
  }}}},
  e: {type: 'Sampler',
    state: {waveform: {data: {src: 'user:sample/.part-e.wav'}}}},
}}

const owned = partsOf(graph)
check('a project carries its own recordings and not the library',
  owned.size == 3 && !owned.has('disk:sample/kick.wav'),
  [...owned].join(' '))

check('...reaching the ones inside a compound',
  owned.has('user:sample/.part-d.wav'))

check('...and the ones a face element holds',
  owned.has('user:sample/.part-e.wav'))

console.log(failed ? `\nproject: ${failed} FAILED` : '\nproject ok')
process.exit(failed ? 1 : 0)
