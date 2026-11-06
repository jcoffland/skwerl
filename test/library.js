// The library store (engine/LibraryStore.js) on a real IndexedDB --
// fake-indexeddb, which runs the spec's transactions and indexes in Node.
// What is checked: an id that survives a move and an overwrite, a document's
// saves kept as versions, one copy of any bytes however many hold them --
// entries or blob tables -- and nothing left once nothing holds it.  Plus the
// hash itself, against Node's own SHA-256 (see engine/blobHash.js).
//
//   node test/library.js
import 'fake-indexeddb/auto'
import {createHash} from 'node:crypto'
import {LibraryStore} from '../src/engine/LibraryStore.js'
import {hashOf, PIECE} from '../src/engine/blobHash.js'
import {check, same, done} from './lib/check.js'

const sha  = data => createHash('sha256').update(data).digest()
const text = async data => typeof data == 'string' ? data : data.text()

let n = 0
const fresh = () => new LibraryStore(`library-test-${n++}`)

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


console.log('\na document')
{
  const s = fresh()
  await s.put('project', 'a/Rise.skwerl', '{"points":[]}', {name: 'Rise'})
  const item = await s.get('project', 'a/Rise.skwerl')

  check('put and get', item?.done && item.meta.name == 'Rise' && !!item.id &&
    !!item.head && !item.hash)
  same('...loads what was put', await s.load('project', 'a/Rise.skwerl'),
    '{"points":[]}')
  same('...listed', (await s.list('project')).files.map(f => f.path),
    ['a/Rise.skwerl'])
  same('...a version, not a blob', [await count(s, 'versions'),
    await count(s, 'blobs')], [1, 0])

  await s.put('project', 'a/Rise.skwerl', '{"points":[1]}')
  const again = await s.get('project', 'a/Rise.skwerl')
  check('an overwrite keeps the id', again.id == item.id)
  same('...and keeps the save it replaces, for a kind with versions',
    (await s.versions('project', 'a/Rise.skwerl')).length, 1)
  const [v] = await s.versions('project', 'a/Rise.skwerl')
  same('...read at its dotted path', await s.load('project', v.path),
    '{"points":[]}')

  await s.put('project', '.hidden', '1')
  await s.put('project', '.hidden', '2')
  await s.put('eq', 'Flat', '1')
  await s.put('eq', 'Flat', '2')
  same('...but not a hidden one`s, nor a kind without', [
    (await s.versions('project', '.hidden')).length,
    (await s.versions('eq', 'Flat')).length], [0, 0])

  await s.move('project', 'a/Rise.skwerl', 'b/Lift.skwerl')
  const moved = await s.get('project', 'b/Lift.skwerl')
  check('a move keeps the id', moved?.id == item.id &&
    !await s.get('project', 'a/Rise.skwerl'))
  check('...and the versions', (await s.versions('project', 'b/Lift.skwerl'))
    .length == 1)

  await s.put('project', 'c/Other.skwerl', 'x')
  let threw = false
  try {await s.move('project', 'b/Lift.skwerl',
    'c/Other.skwerl')} catch (e) {threw = true}
  check('...and refuses an occupied path', threw)

  const id = moved.id
  await s.remove('project', 'b/Lift.skwerl')
  check('a remove leaves a tombstone',
    !await s.get('project', 'b/Lift.skwerl') &&
    s.locate(id)?.gone == 'b/Lift.skwerl')
  same('...and its saves go', (await s.saves(id)).length, 0)
}


console.log('\none copy')
{
  const s = fresh()
  const audio = new Blob([new Uint8Array(1000).fill(3)])

  await s.put('sample', 'kick.wav', audio)
  await s.put('sample', 'copy/kick.wav', audio)
  same('the same bytes twice are one blob', [await count(s, 'blobs'),
    await count(s, 'chunks')], [1, 1])

  await s.remove('sample', 'kick.wav')
  check('...which stays while anything holds it',
    (await text(await s.load('sample', 'copy/kick.wav'))).length == 1000)

  const hash = (await s.get('sample', 'copy/kick.wav')).hash
  await s.put('project', 'Song.skwerl',
    JSON.stringify({blobs: {[hash]: {kind: 'sample', name: 'kick.wav'}}}))
  await s.remove('sample', 'copy/kick.wav')
  same('...a document listing it in its table holds it too',
    await count(s, 'blobs'), 1)

  await s.put('project', 'Song.skwerl', '{}')
  same('...and its versions', await count(s, 'blobs'), 1)
  const [old] = await s.versions('project', 'Song.skwerl')
  await s.dropVersion('project', 'Song.skwerl', old.stamp)
  same('...and goes with the last', [await count(s, 'blobs'),
    await count(s, 'chunks')], [0, 0])
}


console.log('\nwritten as it arrives')
{
  const s = fresh()
  await s.create('recording', 'recent/take', {mime: 'audio/webm'})
  check('a take being written is not listed',
    !(await s.list('recording')).files.length)

  for (let i = 0; i < 3; i++)
    await s.append('recording', 'recent/take', i, new Blob([`part${i} `]))

  same('...but can be read, for recovery',
    await text(await s.load('recording', 'recent/take')), 'part0 part1 part2 ')

  // A container's header is chunk 0, written again once the length is known
  await s.append('recording', 'recent/take', 0, new Blob(['PART0 ']))
  const item = await s.update('recording', 'recent/take',
    {done: true, meta: {sec: 3}})

  const whole = await s.load('recording', 'recent/take')
  same('finished, it is the chunks in order', await text(whole),
    'PART0 part1 part2 ')
  check('...named by their hash', item.hash == await hashOf(whole))
  check('...meta merged', item.meta.mime == 'audio/webm' && item.meta.sec == 3)
  same('...and listed', (await s.list('recording')).files.length, 1)

  await s.put('sample', 'same', new Blob(['abc']))
  await s.create('recording', 'recent/dup')
  await s.append('recording', 'recent/dup', 0, new Blob(['a']))
  await s.append('recording', 'recent/dup', 1, new Blob(['bc']))
  await s.update('recording', 'recent/dup', {done: true})
  same('bytes already held are not kept twice', await count(s, 'blobs'), 2)
  same('...and read back the same',
    await text(await s.load('recording', 'recent/dup')), 'abc')

  const before = await count(s, 'chunks')
  await s.create('recording', 'recent/dead')
  await s.append('recording', 'recent/dead', 0, new Blob(['zzz']))
  await s.remove('recording', 'recent/dead')
  same('a write abandoned leaves nothing', await count(s, 'chunks'), before)
}


console.log('\npreviews, folders, holders')
{
  const s = fresh()
  await s.put('wavetable', 'w.wav', new Blob(['table']))
  await s.putPreview('wavetable', 'w.wav', {frames: 1})
  await s.move('wavetable', 'w.wav', 'x/w.wav')
  same('a preview survives a move',
    (await s.preview('wavetable', 'x/w.wav'))?.frames, 1)

  await s.put('wavetable', 'x/w.wav', new Blob(['other']))
  same('...and is gone with the bytes it was of',
    await s.preview('wavetable', 'x/w.wav'), null)

  await s.put('curve', 'c', '1')
  await s.putPreview('curve', 'c', {d: 1})
  await s.put('curve', 'c', '2')
  same('a document`s goes with its head', await s.preview('curve', 'c'), null)

  await s.mkdir('wavetable', 'empty')
  await s.mkdir('wavetable', 'empty')
  same('a folder is one marker however often it is made',
    (await s.all('wavetable')).filter(i => i.path == 'empty/.dir').length, 1)

  await s.removeDir('wavetable', 'x')
  check('removing a folder removes what is in it',
    !await s.get('wavetable', 'x/w.wav'))

  await s.addVersion('library', 'Lib/Pad', 100, () => '{"a":1}')
  await s.addVersion('library', 'Lib/Pad', 100, () => '{"a":2}')
  const holder = await s.get('library', 'Lib/Pad')
  check('a version of what is not a file is kept on a holder',
    holder?.holder && (await s.versions('library', 'Lib/Pad')).length == 1)
  check('...listed nowhere', !(await s.list('library')).files.length)
  same('...read back', await s.load('library', '.Pad~100'.replace(/^/,
    'Lib/')), '{"a":1}')
}


console.log('\nwhat the account has heard')
{
  const s = fresh()
  await s.put('project', 'S.skwerl', '{"a":1}')
  await s.put('project', 'S.skwerl', '{"a":2}')
  const rec  = await s.get('project', 'S.skwerl')
  const sent = async () => {for (const r of await s.unsent('versions'))
    await s.sent('versions', r.id)}

  const [v] = await s.versions('project', 'S.skwerl')
  await s.dropVersion('project', 'S.skwerl', v.stamp)
  same('a version never sent, dropped, is gone', (await s.saves(rec.id, null,
    true)).length, 1)

  await s.put('project', 'S.skwerl', '{"a":3}')
  await sent()
  const [w] = await s.versions('project', 'S.skwerl')
  await s.dropVersion('project', 'S.skwerl', w.stamp)
  const buried = (await s.saves(rec.id, null, true)).find(r => r.dropped)
  check('one sent leaves a tombstone, to be sent', !!buried?.push &&
    !(await s.versions('project', 'S.skwerl')).length)
  await sent()
  same('...gone once it has', (await s.saves(rec.id, null, true)).length, 1)

  await s.put('project', 'S.skwerl', '{"a":4}')
  const head = (await s.get('project', 'S.skwerl')).head
  await s.rewrite(rec.id, j => j.replace('4', '44'))
  same('rewritten, a version not sent keeps its id',
    (await s.get('project', 'S.skwerl')).head, head)
  await sent()
  same('...one sent', await s.rewrite(rec.id, j => j.replace('44', '5')), 1)
  const now = await s.get('project', 'S.skwerl')
  check('one sent becomes a new version, the old one buried',
    now.head != head && (await s.saves(rec.id, null, true))
      .some(r => r.id == head && r.dropped))
  same('...read as it is now', await s.load('project', 'S.skwerl'), '{"a":5}')
}


console.log('\na holder written over, repaired')
{
  const s = fresh()
  await s.addVersion('library', 'Lib/Pad', 100, () => '{"type":"compound"}')
  await s.put('library', 'Lib/Pad', '{"version":"1.0","components":{}}')
  const rec = await s.get('library', 'Lib/Pad')
  await s.unhead(rec.id, true)
  const now = await s.get('library', 'Lib/Pad')
  check('a holder again, listed nowhere', now.holder && !now.head &&
    !(await s.list('library')).files.length)
  same('...its versions as they were', (await s.versions('library', 'Lib/Pad'))
    .map(v => v.stamp), [100])
}


console.log('\none database an account')
{
  const s = new LibraryStore('library-test-a')
  await s.put('curve', 'Mine', '1')
  let told = 0
  s.onChange(() => told++)

  s.use('library-test-b')
  same('another account`s is another library',
    (await s.list('curve')).files.length, 0)
  check('...and every view is told', 0 < told)

  s.use('library-test-a')
  same('...and back', (await s.list('curve')).files.map(f => f.path), ['Mine'])
}

done('library')
