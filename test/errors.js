// The project error store, and the fields a relink writes.
//
// Both halves are DERIVED state, and getting either wrong is silent:
//
//  - an entry that outlives what it was about leaves a tab up with nothing in
//    it, and one that goes away too early hides a component playing defaults.
//    So what is checked is the lifecycle: a holder re-resolved, a holder gone,
//    and two holders of the same file -- where dropping the entry on the first
//    one is the easy mistake.
//  - a relink that writes `src` alone leaves the old file's edits over the new
//    file's samples.  The inverse matters as much: a key the bag never held has
//    to come back as null and not as `undefined`, which would leave the key in
//    place holding it.
//
// The last section is the hook itself, against a real resolve: the store is
// only worth anything if MediaResolve reaches it, and that is one line in a
// catch nothing else covers.
//
//   node test/errors.js       (regenerate test/.work first: test/build.sh)
import {join} from 'path'
import {WORK} from './harness.js'

// No installGlobals: nothing here decodes anything.  A resolve of a file that
// is not there fails at the fetch, well before the kernels a component would
// want (see the last section).
const {default: media, mediaFailed, clearHolder, clearAll, errorCount,
  mediaErrors, mediaHolders} = await import(join(WORK, 'engine/projectErrors.js'))
const {relinkFields, bagPatch} =
  await import(join(WORK, 'engine/relink.js'))
const {default: resolveMedia} =
  await import(join(WORK, 'engine/MediaResolve.js'))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(56)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)

const KICK = 'disk:sample/ovriga/Dance_Kit/Kick.wav'
const HAT  = 'disk:sample/ovriga/Rnb_Kit/hatz4.wav'
const TBL  = 'user:wavetable/mine/Growl.wav'

const holder = (key, cid = key, port, data = {}) => ({key, cid, port, data})


console.log('\nthe store')

clearAll()
mediaFailed(KICK, holder('sampler1'))
check('one failure is one entry', errorCount() == 1)
check('...keyed by the uri', !!media[KICK])

const one = media[KICK]
check('...carrying kind, source and path',
  one.kind == 'sample' && one.source == 'disk' &&
  one.path == 'ovriga/Dance_Kit/Kick.wav')
check('...and the file name for a label', one.name == 'Kick.wav')

// Every resolve pass calls this before trying again, so a holder recorded
// twice must not accumulate
mediaFailed(KICK, holder('sampler1'))
check('the same holder twice is one holder', media[KICK].keys.length == 1)

mediaFailed(KICK, holder('sampler2'))
check('a second holder of one file joins it', media[KICK].keys.length == 2)
check('...and is still one entry', errorCount() == 1)

// The easy mistake: dropping the entry when the FIRST of two holders resolves
clearHolder('sampler1')
check('one holder of two resolving keeps the entry', errorCount() == 1)
check('...minus that holder', media[KICK].keys.length == 1 &&
  media[KICK].keys[0] == 'sampler2')

clearHolder('sampler2')
check('the last holder resolving drops the entry', errorCount() == 0)

// A holder asking for something else now must not stay on the old entry
clearAll()
mediaFailed(KICK, holder('sampler1'))
mediaFailed(HAT,  holder('sampler1'))
check('one holder can be blamed for two files', errorCount() == 2)
clearHolder('sampler1')
check('...and clearing it drops both', errorCount() == 0)

clearAll()
mediaFailed(KICK, holder('a'))
mediaFailed(HAT,  holder('b'))
check('order is the order they were found',
  eq(mediaErrors().map(e => e.uri), [KICK, HAT]))

// A uri with no kind is not a media reference and cannot be located
clearAll()
mediaFailed('', holder('a'))
mediaFailed(null, holder('b'))
check('nothing is recorded for a missing uri', errorCount() == 0)


console.log('\nthe fields a relink writes')

const wt = relinkFields('wavetable', TBL, 'Growl.wav')
check('a wavetable takes src and name',
  wt.src == TBL && wt.name == 'Growl')
check('...and drops the frames and table it had',
  wt.frames === null && wt.table === null)
check('...and nothing else', eq(Object.keys(wt).sort(),
  ['frames', 'name', 'src', 'table']))

const sm = relinkFields('sample', KICK, 'Kick.wav')
check('a sample takes src and name', sm.src == KICK && sm.name == 'Kick')
check('...and drops the edits and params it had',
  eq(sm.edits, []) && eq(sm.params, {}))

// A Sampler handed a recording is the same component with the same fields
check('a recording drops what a sample drops',
  eq(Object.keys(relinkFields('recording', KICK, 'x.wav')).sort(),
    Object.keys(sm).sort()))

check('a kind with nothing derived takes src and name only',
  eq(Object.keys(relinkFields('curve', 'disk:curve/a.skwerl-curve')).sort(),
    ['name', 'src']))

// What the error panel is in: no name to hand it, only the uri
check('the path supplies the name where there is none',
  relinkFields('sample', KICK).name == 'Kick')
check('...and the extension is off it either way',
  relinkFields('sample', KICK, 'Kick.wav').name == 'Kick')


console.log('\nthe patch it becomes')

const bag = {src: HAT, name: 'hatz4', edits: [{trim: 1}]}
const {patch, inverse} = bagPatch(bag, ['data'], relinkFields('sample', KICK))

check('one op per field', patch.length == 4 && inverse.length == 4)
check('...rooted where the edit is applied',
  patch.every(op => op[0] == 'set' && op[1][0] == 'data'))
check('...naming the field under it',
  eq(patch.map(op => op[1][1]).sort(), ['edits', 'name', 'params', 'src']))
check('the inverse restores what the bag held',
  eq(inverse.find(op => op[1][1] == 'src')[2], HAT) &&
  eq(inverse.find(op => op[1][1] == 'edits')[2], [{trim: 1}]))
check('...and null for a key it never held',
  inverse.find(op => op[1][1] == 'params')[2] === null)

// A growing component addresses one entry of a list, so the root is not always
// ['data'] -- the caller's path is used as given
const deep = bagPatch({}, ['data', 'strips', 2], {src: KICK})
check('the path given is the path used',
  eq(deep.patch[0][1], ['data', 'strips', 2, 'src']))


console.log('\nthe hook, against a real resolve')

// A wavetable, because that path fetches the file and nothing else: a sample
// asks the page cache how long it is first, and failing there would prove the
// catch works for the wrong reason.  The fetch is of a root-relative url, so
// this needs no server and no network -- it cannot resolve one at all.
clearAll()

const graph = {components: {
  osc: {type: 'Wavetable', data: {src: 'disk:wavetable/nope/missing.wav'}},
  two: {type: 'Wavetable', data: {src: 'disk:wavetable/nope/missing.wav'}},
  ok:  {type: 'Gain',      data: {}},
}}

await resolveMedia(graph, null)

check('a resolve of a missing file records it', errorCount() == 1)
check('...once, with both components on it',
  media['disk:wavetable/nope/missing.wav']?.keys.length == 2)

const found = mediaHolders(mediaErrors()[0])
check('...naming them where an edit can reach them',
  eq(found.map(h => h.cid).sort(), ['osc', 'two']))
// Identity and not equality: the panel patches THIS object, and a reactive
// store would have handed back a proxy that only looks like it
check('...and the bag the fix has to patch, not a copy of it',
  found.every(h => h.data === graph.components[h.cid].data))
check('a component holding no media is not in it',
  !found.some(h => h.cid == 'ok'))

// The prune: the same resolve with the holders gone takes the entry with them,
// which is what stops a tab outliving the project it was about
delete graph.components.osc
delete graph.components.two
await resolveMedia(graph, null)
check('a resolve without them drops the entry', errorCount() == 0)


console.log(failed ? `\nerrors: ${failed} FAILED` : '\nerrors ok')
process.exit(failed ? 1 : 0)
