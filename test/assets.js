// The asset store (engine/AssetStore.js) on a real IndexedDB -- fake-indexeddb,
// which runs the spec's transactions and indexes in Node.  What is checked is
// what the store promises over the one it replaced: an id that survives a move and an
// overwrite, one copy of any bytes however many items hold them, and nothing
// left behind once nothing holds it.  Plus the hash itself, against Node's own
// SHA-256 (see engine/blobHash.js).
//
//   node test/assets.js
import 'fake-indexeddb/auto'
import {createHash} from 'node:crypto'
import {AssetStore} from '../src/engine/AssetStore.js'
import {hashOf, PIECE} from '../src/engine/blobHash.js'
import {check, done} from './lib/check.js'

const sha = data => createHash('sha256').update(data).digest()
const text = async data => typeof data == 'string' ? data : data.text()

let n = 0
const fresh = () => new AssetStore(`assets-test-${n++}`)

// What the store holds underneath, to see that a copy was or was not made
const count = async (store, name) =>
  new Promise(async resolve => {
    const r = (await store.store(name)).count()
    r.onsuccess = () => resolve(r.result)
  })


console.log('the hash')
{
  const small = new TextEncoder().encode('hello')
  check('a piece is the SHA-256 of the SHA-256',
    await hashOf(small) == sha(sha(small)).toString('hex'))

  const big = new Uint8Array(2 * PIECE + 1234).map((_, i) => i * 7)
  const list = Buffer.concat([0, 1, 2].map(i =>
    sha(big.subarray(i * PIECE, (i + 1) * PIECE))))
  check('...and a long one the hash of its pieces` hashes, in order',
    await hashOf(new Blob([big])) == sha(list).toString('hex'))

  check('a string hashes as its UTF-8',
    await hashOf('héllo') == await hashOf(new TextEncoder().encode('héllo')))
}


console.log('\nan item')
{
  const s = fresh()
  await s.put('curve', 'a/Rise', '{"points":[]}', {name: 'Rise'})
  const item = await s.get('curve', 'a/Rise')

  check('put and get', item?.done && item.meta.name == 'Rise' && !!item.id)
  check('...loads what was put', await s.load('curve', 'a/Rise') ==
    '{"points":[]}')
  check('...listed', (await s.list('curve')).files.map(f => f.path).join() ==
    'a/Rise')

  await s.put('curve', 'a/Rise', '{"points":[1]}')
  const again = await s.get('curve', 'a/Rise')
  check('an overwrite keeps the id', again.id == item.id)
  check('...and drops the bytes nothing holds now',
    await count(s, 'blobs') == 1 && await count(s, 'data') == 1)

  await s.move('curve', 'a/Rise', 'b/Lift')
  const moved = await s.get('curve', 'b/Lift')
  check('a move keeps the id', moved?.id == item.id &&
    !await s.get('curve', 'a/Rise'))
  check('...and the bytes', await s.load('curve', 'b/Lift') ==
    '{"points":[1]}')

  await s.put('curve', 'c/Other', 'x')
  let threw = false
  try {await s.move('curve', 'b/Lift', 'c/Other')} catch (e) {threw = true}
  check('...and refuses an occupied path', threw)

  await s.remove('curve', 'b/Lift')
  check('a remove drops its bytes', !await s.get('curve', 'b/Lift') &&
    await count(s, 'blobs') == 1)
}


console.log('\none copy')
{
  const s = fresh()
  const audio = new Blob([new Uint8Array(1000).fill(3)])

  await s.put('sample', 'kick.wav', audio)
  await s.put('sample', 'copy/kick.wav', audio)
  check('the same bytes twice are one blob', await count(s, 'blobs') == 1 &&
    await count(s, 'data') == 1)

  await s.remove('sample', 'kick.wav')
  check('...which stays while anything holds it',
    (await text(await s.load('sample', 'copy/kick.wav'))).length == 1000)

  await s.remove('sample', 'copy/kick.wav')
  check('...and goes with the last', await count(s, 'blobs') == 0 &&
    await count(s, 'data') == 0)
}


console.log('\nwritten as it arrives')
{
  const s = fresh()
  await s.create('recording', 'recent/take', {mime: 'audio/webm'})
  check('a take being written is not listed',
    !(await s.list('recording')).files.length)

  for (let i = 0; i < 3; i++)
    await s.append('recording', 'recent/take', i, new Blob([`part${i} `]))

  check('...but can be read, for recovery',
    await text(await s.load('recording', 'recent/take')) ==
      'part0 part1 part2 ')

  // A container's header is chunk 0, written again once the length is known
  await s.append('recording', 'recent/take', 0, new Blob(['PART0 ']))
  const item = await s.update('recording', 'recent/take',
    {size: 18, done: true, meta: {sec: 3}})

  const whole = await s.load('recording', 'recent/take')
  check('finished, it is the chunks in order', await text(whole) ==
    'PART0 part1 part2 ', await text(whole))
  check('...named by their hash', item.hash == await hashOf(whole))
  check('...meta merged', item.meta.mime == 'audio/webm' && item.meta.sec == 3)
  check('...and listed', (await s.list('recording')).files.length == 1)

  await s.put('sample', 'same', new Blob(['abc']))
  await s.create('recording', 'recent/dup')
  await s.append('recording', 'recent/dup', 0, new Blob(['a']))
  await s.append('recording', 'recent/dup', 1, new Blob(['bc']))
  await s.update('recording', 'recent/dup', {done: true})
  check('bytes already held are not kept twice', await count(s, 'blobs') == 2,
    `${await count(s, 'blobs')} blobs`)
  check('...and read back the same',
    await text(await s.load('recording', 'recent/dup')) == 'abc')

  const before = await count(s, 'data')
  await s.create('recording', 'recent/dead')
  await s.append('recording', 'recent/dead', 0, new Blob(['zzz']))
  await s.remove('recording', 'recent/dead')
  check('a write abandoned leaves nothing',
    await count(s, 'data') == before, `${await count(s, 'data')} chunks`)
}


console.log('\npreviews and folders')
{
  const s = fresh()
  await s.put('wavetable', 'w.wav', new Blob(['table']))
  await s.putPreview('wavetable', 'w.wav', {frames: 1})
  await s.move('wavetable', 'w.wav', 'x/w.wav')
  check('a preview survives a move',
    (await s.preview('wavetable', 'x/w.wav'))?.frames == 1)

  await s.put('wavetable', 'x/w.wav', new Blob(['other']))
  check('...and is gone with the bytes it was of',
    await s.preview('wavetable', 'x/w.wav') == null)

  await s.mkdir('wavetable', 'empty')
  await s.mkdir('wavetable', 'empty')
  check('a folder is one marker however often it is made',
    (await s.all('wavetable')).filter(i => i.path == 'empty/.dir').length == 1)

  await s.removeDir('wavetable', 'x')
  check('removing a folder removes what is in it',
    !await s.get('wavetable', 'x/w.wav'))
}


// A version-1 library kept a version as an item of its own, at its dotted path
console.log('\nversions folded in')
{
  const name = `assets-test-${n++}`
  const v1   = await new Promise(resolve => {
    const open = indexedDB.open(name, 1)
    open.onupgradeneeded = () => {
      const db = open.result
      db.createObjectStore('assets', {keyPath: 'id'})
        .createIndex('path', ['kind', 'path'], {unique: true})
      open.transaction.objectStore('assets').createIndex('hash', 'hash')
      db.createObjectStore('blobs', {keyPath: 'hash'})
      db.createObjectStore('data', {keyPath: ['data', 'seq']})
      db.createObjectStore('previews', {keyPath: 'hash'})
    }
    open.onsuccess = () => resolve(open.result)
  })

  const tx = v1.transaction(['assets', 'blobs', 'data'], 'readwrite')
  const blob = (hash, text) => {
    tx.objectStore('data').put({data: hash, seq: 0, chunk: text})
    tx.objectStore('blobs').put({hash, data: hash, size: text.length})
  }
  const item = (id, kind, path, hash) => tx.objectStore('assets').put(
    {id, kind, path, hash, size: 1, mtime: 1, meta: {}, done: true})

  blob('h-now', 'now'); blob('h-old', 'old'); blob('h-entry', 'entry')
  item('song', 'project', 'Song.skwerl', 'h-now')
  item('v1', 'project', '.Song.skwerl~100', 'h-old')
  item('v2', 'library', 'Lib/.Pad~200', 'h-entry')
  await new Promise(r => tx.oncomplete = r)
  v1.close()

  const s = new AssetStore(name)
  const song = await s.get('project', 'Song.skwerl')
  check('a version becomes an entry of its file', song.id == 'song' &&
    song.versions?.length == 1 && song.versions[0].stamp == 100)
  check('...not an item of its own', (await s.all('project')).length == 1)
  check('...and reads back where it always did',
    await s.load('project', '.Song.skwerl~100') == 'old')

  const holder = await s.get('library', 'Lib/Pad')
  check('a version of what is not a file is kept on a holder',
    holder?.holder && (await s.versions('library', 'Lib/Pad')).length == 1)
  check('...listed nowhere', !(await s.list('library')).files.length)

  await s.put('project', 'Song.skwerl', 'newer')
  check('a version keeps its bytes when the file moves on',
    await s.load('project', '.Song.skwerl~100') == 'old' &&
    await count(s, 'blobs') == 3)

  await s.dropVersion('project', 'Song.skwerl', 100)
  check('...and they go with it', await count(s, 'blobs') == 2)
}


done('assets')
