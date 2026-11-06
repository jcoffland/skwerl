// Ids for what is under the media root (src/server/assetIds.js): assigned once,
// kept across a rename and an edit, split between the manifest in git (what
// ships) and the local one (everything else), and a file's hash the same one
// the browser names its blob by (engine/blobHash.js).
//
// A media root of its own in a temporary directory, never the repo's.
//
//   node test/assetids.js
import fs   from 'fs'
import os   from 'os'
import path from 'path'
import {check, same, done} from './lib/check.js'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'skwerl-ids-'))
const media = path.join(tmp, 'media')
process.env.SKWERL_MEDIA = media
process.chdir(tmp)

const put = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(media, rel)), {recursive: true})
  fs.writeFileSync(path.join(media, rel), text)
}

put('shipped.json', JSON.stringify({wavetables: ['skwerl/*.wav']}))
put('wavetables/skwerl/Default.wav', 'RIFF default')
put('wavetables/pack/Growl.wav', 'RIFF growl')

const {assetIds, shippedIds} = await import('../src/server/assetIds.js')
const {hashFile} = await import('../src/server/blobIndex.js')
const {hashOf} = await import('../src/engine/blobHash.js')

const find = (ids, p) => Object.keys(ids).find(id => ids[id][1] == p)
const git   = () => JSON.parse(fs.readFileSync(path.join(media, 'assets.json')))
const local = () => JSON.parse(fs.readFileSync(
  path.join(tmp, '.cache', 'media', 'assets.json')))


console.log('assigned')
let ids = assetIds()
const def   = find(ids, 'skwerl/Default.wav')
const growl = find(ids, 'pack/Growl.wav')

check('every file has an id', def && growl && def != growl)
check('what ships is in the manifest in git', git()[def] && !git()[growl])
check('...the rest in the local one', local()[growl] && !local()[def])
same('a build carries only what ships', Object.keys(shippedIds()), [def])

const full = path.join(media, 'wavetables/pack/Growl.wav')
same('the hash is the blob`s', hashFile(full),
  await hashOf(new Blob([fs.readFileSync(full)])))


console.log('\nkept')
fs.renameSync(full, path.join(media, 'wavetables/pack/Growl Renamed.wav'))
ids = assetIds()
same('a rename keeps the id', find(ids, 'pack/Growl Renamed.wav'), growl)
check('...and leaves nothing at the old path',
  !find(ids, 'pack/Growl.wav'))

put('wavetables/skwerl/Default.wav', 'RIFF edited')
ids = assetIds()
same('an edit in place keeps it too', find(ids, 'skwerl/Default.wav'), def)

put('wavetables/pack/Copy.wav', 'RIFF growl')
ids = assetIds()
const copy = find(ids, 'pack/Copy.wav')
check('a copy of a file still there is a file of its own',
  copy && copy != growl)

fs.renameSync(path.join(media, 'wavetables/skwerl/Default.wav'),
  path.join(media, 'wavetables/pack/Default.wav'))
ids = assetIds()
check('moved after an edit, it is found by its name; out of what ships, ' +
  'in the local manifest',
  find(ids, 'pack/Default.wav') == def && local()[def] && !git()[def])

const before = fs.readFileSync(path.join(media, 'assets.json'), 'utf8')
assetIds()
same('nothing changed, nothing written',
  fs.readFileSync(path.join(media, 'assets.json'), 'utf8'), before)


fs.rmSync(tmp, {recursive: true, force: true})
done('assetids')
