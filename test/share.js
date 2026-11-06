// Publishing a project (engine/share.js): the manifest it pins -- every asset
// of the user's own it uses, at the save it is at -- and what is refused
// because the account does not have it yet; and opening one, its ids read
// through the link (engine/ShareSource.js); and remixing one, its refs read
// as the account holds them.  The server is a stand-in; the real one is in
// api/test.mjs.
//
//   node test/share.js       (regenerate test/.work first: test/build.sh)
import 'fake-indexeddb/auto'
import {join} from 'path'
import {installGlobals, WORK} from './lib/harness.js'
import {check, same, done} from './lib/check.js'

await installGlobals()

// What a browser keeps across a reload
const kept = new Map
globalThis.localStorage = {getItem: k => kept.get(k) ?? null,
  setItem: (k, v) => kept.set(k, String(v)), removeItem: k => kept.delete(k)}

const at = path => import(join(WORK, path))
const {default: registry, format, parse} =
  await at('engine/MediaRegistry.js')
const {default: user}             = await at('engine/AssetStore.js')
const {default: media}            = await at('engine/MediaLibrary.js')
const {default: libraries}        = await at('engine/Libraries.js')
const {cacheKey}                  = await at('engine/idbPages.js')
const {publish, manifestOf, openShare, closeShare, remix, openRefs} =
  await at('engine/share.js')

await registry.ready()

// One of the app's own, with an id as what ships has (see assetIds.js)
media.ids.set('shipped-id', {kind: 'sample', path: 'shipped.wav'})
media.paths.set('sample/shipped.wav', 'shipped-id')

const sent = []
const http = {post: async (path, body) => {
  sent.push({path, body})
  return {code: 'Abcd1234'}
}}

// Sent, as a sync leaves it
const synced = async (kind, path) => {
  const rec = await user.record(kind, path)
  await user.clean(rec.id, rec.dirty)
  return user.record(kind, path)
}

await user.put('sample', 'kick.wav', new Blob(['RIFFkick']))
await user.put('sample', 'pad.wav', new Blob(['RIFFpad']))
await user.put('sample', 'loop.skwerl-samp', JSON.stringify(
  {samp: 2, src: format('user', 'sample', 'pad.wav'), regions: []}))
const kick = format('user', 'sample', 'kick.wav')
const loop = format('user', 'sample', 'loop.skwerl-samp')

const project = {components: {
  a: {type: 'Sampler', data: {src: kick}},
  b: {type: 'Sampler', data: {src: loop}},
  c: {type: 'Sampler', data: {src: format('disk', 'sample', 'shipped.wav')}},
}}
await user.put('project', 'Song.skwerl', JSON.stringify(project))
const song = format('user', 'project', 'Song.skwerl')


console.log('refused')
{
  let err = ''
  try {await publish(http, song)} catch (e) {err = e.message}
  same('a project not synced yet', err, 'Song.skwerl is not synced yet')

  await synced('project', 'Song.skwerl')
  err = ''
  try {await publish(http, song)} catch (e) {err = e.message}
  check('...nor what it uses', /is not synced yet$/.test(err), err)
  same('...and nothing sent', sent.length, 0)
}


console.log('\npublished')
{
  const recs = {}
  for (const path of ['kick.wav', 'pad.wav', 'loop.skwerl-samp'])
    recs[path] = await synced('sample', path)

  same('the manifest: what it uses and what that uses, each at its save --',
    (await manifestOf(song)).map(a => [a.path, a.hash]).sort(),
    Object.entries(recs).map(([path, r]) => [path, r.hash]).sort())
  check('...none of the app`s own', project.components.c.data.src ==
    'asset:sample/shipped-id')

  same('published, a code', await publish(http, song), 'Abcd1234')
  const {body} = sent[0]
  const rec    = await user.record('project', 'Song.skwerl')
  check('...the project at its save', body.asset == rec.id &&
    body.hash == rec.hash)
  same('...and the manifest beside it', JSON.parse(body.manifest).length, 3)
}


console.log('\nkept here')
{
  await user.put('recording', 'recent/take.wav', new Blob(['RIFFtake']))
  await synced('recording', 'recent/take.wav')
  await user.put('project', 'Song.skwerl', JSON.stringify({components: {
    t: {type: 'Sampler', data: {src: format('user', 'recording',
      'recent/take.wav')}}}}))
  await synced('project', 'Song.skwerl')

  let err = ''
  try {await publish(http, song)} catch (e) {err = e.message}
  same('a take nobody kept is not shared', err,
    'recent/take.wav is kept on this device only')
}


console.log('\nopened')
{
  // As the publisher has it: a document, and a library linked to
  const ref = {lib: 'Synths', name: 'Lead', id: 'e-lead'}
  await user.put('library', 'Synths.skwerl-lib', JSON.stringify({
    library: 'Synths', version: '1.0', components: {Lead: {id: 'e-lead',
      type: 'compound', data: {graph: {components: {s: {type: 'Sampler',
        data: {banks: [{src: kick}]}}}}}}}}))
  await libraries.load('Synths.skwerl-lib')
  await user.put('project', 'Linked.skwerl', JSON.stringify({components: {
    a: {type: 'Sampler', data: {src: loop}},
    box: {type: 'compound', ref}}}))
  await synced('library', 'Synths.skwerl-lib')
  const proj = await synced('project', 'Linked.skwerl')
  const manifest = await manifestOf(format('user', 'project', 'Linked.skwerl'))

  // The server and S3: the snapshot, and bytes by hash
  const bytes = new Map([[proj.hash,
    await user.load('project', 'Linked.skwerl')]])
  for (const a of manifest) bytes.set(a.hash, await user.load(a.kind, a.path))
  const fetched = [], lies = new Set
  const reply = body => ({ok: !!body, status: body ? 200 : 404,
    statusText: 'Not found', json: async () => body, blob: async () => body})

  globalThis.fetch = async url => {
    const m = /^\/api\/shares\/(\w+)(?:\/blobs\/(\w+))?$/.exec(url)
    if (m && !m[2]) return reply(m[1] == 'Abcd1234' && {path: 'Linked.skwerl',
      by: 'someone', published: 1000, hash: proj.hash,
      manifest: JSON.stringify(manifest)})
    if (m) return reply(bytes.has(m[2]) && {url: `mem:${m[2]}`})

    const hash = url.slice(4)
    fetched.push(hash)
    return reply(new Blob([lies.has(hash) ? 'lies' : bytes.get(hash)]))
  }

  // ...and another browser: none of it here
  for (const a of manifest) await registry.remove(`asset:${a.kind}/${a.id}`)
  delete libraries.libs.Synths
  check('the viewer has none of it', parse(kick).missing)

  const got = await openShare('Abcd1234')
  check('a link opens its project', got.path == 'Linked.skwerl' &&
    got.by == 'someone' && got.project.components.box.ref.id == 'e-lead')
  same('its ids read through it', parse(kick).source, 'share')
  same('...the bytes', await (await registry.raw(kick)).text(), 'RIFFkick')
  same('...and what a document refers to', await (await registry.raw(
    format('share', 'sample', 'pad.wav'))).text(), 'RIFFpad')
  same('...once, however often read', (await registry.raw(kick),
    fetched.filter(h => h == manifest.find(a => a.path == 'kick.wav').hash)
      .length), 1)
  same('...its pages cached under the bytes` name, as the user`s own',
    cacheKey(kick, await registry.item(kick)),
    `blob-${manifest.find(a => a.path == 'kick.wav').hash}`)

  check('its library plays', libraries.get(ref)?.id == 'e-lead')
  check('...but is not the user`s: not listed, not written',
    !libraries.list().some(l => /Synths/.test(l.name)) &&
    !libraries.writable(libraries.refOf(ref).lib))

  closeShare()
  lies.add(manifest.find(a => a.path == 'pad.wav').hash)
  await openShare('Abcd1234')
  let err = ''
  try {await registry.raw(format('share', 'sample', 'pad.wav'))}
  catch (e) {err = e.message}
  same('bytes that are not what was shared are refused', err,
    'Not what was shared')

  closeShare()
  check('left, none of it is here', parse(kick).missing &&
    !libraries.get(ref))

  err = ''
  try {await openShare('Nothing1')} catch (e) {err = e.message}
  same('a link to nothing says so', err, 'Not found')


  console.log('\nremixed')
  lies.clear()
  const viaLink = globalThis.fetch
  let asked = []
  globalThis.fetch = async (url, opts) => {
    asked.push(url)
    if (url == '/api/shares/Abcd1234/remix') return reply({id: 'q-id'})
    if (url == '/api/refs') return reply(manifest.map(a => ({project: 'q-id',
      id: a.id, kind: a.kind, path: a.path, hash: a.hash, size: a.size})))
    const m = /^\/api\/blobs\/(\w+)$/.exec(url)
    if (m) return reply(bytes.has(m[1]) && {url: `mem:${m[1]}`})
    return viaLink(url, opts)
  }

  same('a remix is a project of the account`s own',
    await remix('Abcd1234', 'Mine.skwerl'), 'q-id')
  same('...its refs kept in the browser, a library`s read ahead',
    JSON.parse(kept.get('skwerl-refs')).find(r => r.kind == 'library')
      ?.lib?.library, 'Synths')

  asked = []
  openRefs('q-id')
  same('opened, what it uses reads through its refs',
    await (await registry.raw(kick)).text(), 'RIFFkick')
  check('...as the account holds it, not through the link',
    asked.some(u => u.startsWith('/api/blobs/')) &&
    !asked.some(u => u.startsWith('/api/shares/')), asked.join(' '))
  check('...its library too', libraries.get(ref)?.id == 'e-lead')

  // Copy on write: nothing of someone else's is written, so a save of it is
  // always somewhere of the user's own -- a browser has no folder of it to
  // save into -- and what played it is pointed there
  check('none of it can be written', !registry.writable(kick) &&
    !libraries.writable(libraries.refOf(ref).lib))
  err = ''
  try {await registry.write('sample', parse(kick).path, 'x', {}, 'share')}
  catch (e) {err = e.message}
  check('...a write to it refused', !!err, err)
  same('...and no folder of it to save into', (await registry.list(
    {source: 'share'})).length, 0)

  openRefs('another')
  check('another project reads none of it', parse(kick).missing &&
    !libraries.get(ref))
}

done('share')
