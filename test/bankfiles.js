// Every bank holder's banks through its own file and back, as the banks dialog
// moves them (components/BanksDialog.vue, docs/Banks_Dialog.md): what each
// adapter saves, written into the library, and what it reads back out --
// inline banks as themselves, references as references, carried data as
// what it was carried from.
//
// The adapters are mixins, called here on a host made of their computeds and
// methods (as Vue would bind them) over a config; the library is in memory
// (see lib/memStore.js).  The note editors' adapter is NoteEditor.vue's own,
// loaded as its script (see lib/vueScript.mjs).
//
//   test/build.sh && node test/bankfiles.js
import {join}       from 'path'
import {register}   from 'node:module'
import {WORK}       from './lib/harness.js'
import {memStore}   from './lib/memStore.js'
import {check, same, done} from './lib/check.js'

register('./lib/vueScript.mjs', import.meta.url,
  {data: ['ui/kinds/note/NoteEditor.vue']})

const load = async p => (await import(join(WORK, p))).default
const lib  = p => import(join(WORK, p))

const user     = await load('engine/LibraryStore.js')
const registry = await load('engine/MediaRegistry.js')
const {savableFor}    = await lib('engine/mediaSave.js')
const {nesFile, blankPreset, blankLayer} = await lib('algo/nesInst.js')
const {wavFromDoc}    = await lib('engine/wtWave.js')
const {docOf}         = await lib('engine/frameDoc.js')
const {readWavetable, tableSamples, wavetableFile} =
  await lib('engine/wavetableFile.js')
const {blankSamp}     = await lib('engine/sampleDoc.js')
const {pm6File, readPresets} = await lib('engine/pm6File.js')
const {initPreset}    = await lib('algo/SyxFile.js')
const {default: WaveFile} = await lib('algo/WaveFile.js')
const {hashOf: blobHash}  = await lib('engine/blobHash.js')

// What a bank's `src` is now it is carried (see engine/carry.js): `blob`, or
// `doc`, a copy
const sort = src => src?.split(':')[0] ?? null

memStore(user)


// A host as Vue would make it: every computed a getter and every method bound,
// mixins and `extends` first, the component last, and `own` -- the config and
// what a host supplies -- over all of them
function hostOf(def, own) {
  const parts = []
  const walk  = o => {
    if (o.extends) walk(o.extends)
    for (const m of o.mixins ?? []) walk(m)
    parts.push(o)
  }
  walk(def)

  const h = {$options: Object.assign({}, ...parts), messages: [],
    $root: {timeSig: [4, 4], bpm: 120, message: m => h.messages.push(m)}}

  for (const o of parts) {
    for (const [k, f] of Object.entries(o.computed ?? {}))
      Object.defineProperty(h, k, {get: f.bind(h), configurable: true})
    for (const [k, f] of Object.entries(o.methods ?? {})) h[k] = f.bind(h)
  }

  return Object.defineProperties(h, Object.getOwnPropertyDescriptors(own))
}


// A host's own banks as its config holds them, `data.banks`
const banked = (def, banks, more = {}) => hostOf(def, {
  comp: {type: 'X', data: {banks, bank: 0}}, ui: {}, at: ['data'],
  get bag() {return this.comp.data},
  ...more,
})


// What the dialog's Save writes, written where `path` says; its uri
async function saved(h, list, path, opts) {
  const comp = await h.banksComp(JSON.parse(JSON.stringify(list)), opts)
  const spec = savableFor(comp.type)
  const data = spec.data(comp)
  const kind = spec.kind

  await registry.write(kind, path + spec.ext, data instanceof Blob ? data
    : new Blob([data]))
  return `user:${kind}/${path}${spec.ext}`
}


const put = async (kind, path, data) => {
  await registry.write(kind, path, new Blob([data]))
  return `user:${kind}/${path}`
}


// --- NES Instrument: presets, inline ----------------------------------------
console.log('NES Instrument')
{
  const nesBank = await load('ui/nesBank.js')
  const lead = {...blankPreset(), name: 'Lead', layers: [
    {...blankLayer('pulse'), vol: {steps: [15, 12, 8], loop: -1, release: -1}}]}
  const list = [lead, {...blankPreset(), name: 'Blank'}]
  const h    = banked(nesBank, list)

  const uri  = await saved(h, list, 'nes/Pair')
  const back = await h.readBanks([uri])
  same('two presets, as written', back.map(p => p.name), ['Lead', 'Blank'])
  check('...the same presets', nesFile(back) == nesFile(list))

  const one = await h.readBanks([await saved(h, [lead], 'nes/One')])
  check('one, as the plain preset', one.length == 1 &&
    !JSON.parse(await registry.text('user:nes/nes/One.skwerl-nes')).presets)
}


// --- Piano Roll and Beat Seq: patterns, inline ------------------------------
console.log('Piano Roll')
{
  const NoteEditor = await load('ui/kinds/note/NoteEditor.vue')
  const pats = [
    {name: 'Up', notes: [{t: 0, dur: 0.5, vel: 1, note: 60},
      {t: 1, dur: 0.5, vel: 0.5, note: 64}], play: {from: 0, bars: 1}},
    {name: 'Down', notes: [{t: 0, dur: 1, vel: 0.75, note: 67},
      {t: 4, dur: 2, vel: 0.25, note: 55}], play: {from: 0, bars: 2}}]
  const h = hostOf(NoteEditor, {comp: {type: 'PianoRoll',
    data: {patterns: pats, pattern: 0}}, ui: {}})

  const back = await h.readBanks([await saved(h, pats, 'midi/Two')])
  check('a track a pattern', back.length == 2)
  same('...the notes where they were', back.map(p => p.notes.map(n =>
    [n.t, n.dur, n.note])), pats.map(p => p.notes.map(n => [n.t, n.dur, n.note])))
  check('...as hard, to MIDI\'s 127 steps', back.every((p, i) =>
    p.notes.every((n, j) => Math.abs(n.vel - pats[i].notes[j].vel) <= 1 / 127)))
  same('...as long', back.map(p => p.play.bars), [1, 2])
  same('...named for the file, which MIDI holds no names for',
    back.map(p => p.name), ['Two 1', 'Two 2'])
}

console.log('Beat Seq')
{
  const SeqEditor = await load('ui/kinds/seq/SeqEditor.js')
  const pats = [
    {name: 'Kick', notes: [{t: 0, dur: 0.25, vel: 1},
      {t: 1, dur: 0.25, vel: 0.5}], play: {from: 0, bars: 1}},
    {name: 'Hat', notes: [{t: 0.5, dur: 0.25, vel: 0.8, chance: 0.5}],
      play: {from: 0, bars: 1}}]
  const h = hostOf(SeqEditor, {comp: {type: 'BeatSeq',
    data: {patterns: pats, pattern: 0}}, ui: {}})

  const back = await h.readBanks([await saved(h, pats, 'seq/Kit')])
  same('every sequence, named and as written', back, pats)
}


// --- Distortion: frame documents, inline ------------------------------------
console.log('Distortion')
{
  const xferBank = await load('ui/xferBank.js')
  const list = [
    {name: 'Soft', frames: [{kind: 'equation', src: 'tanh(3*x)'}], frame: 0},
    {name: 'Odd', frames: [{kind: 'harm', amps: [1, 0, 0.3]},
      {kind: 'harm', amps: [1, 0, 0.6]}], frame: 0}]
  const h = banked(xferBank, list)

  const back = await h.readBanks([await saved(h, list, 'Pair')])
  same('every document, its descriptions kept', back.map(b =>
    [b.name, b.frames]), list.map(b => [b.name, docOf(b).frames]))
  same('...an equation still one', back[0].frames[0].src, 'tanh(3*x)')
}


// --- Wavetable: references ---------------------------------------------------
console.log('Wavetable')
{
  const tableBank = await load('ui/tableBank.js')
  const doc = {frames: [{kind: 'harm', amps: [1, 0.5]}, {kind: 'harm', amps: [1]}]}
  const wav = await put('wavetable', 'src/Saw.wav', wavFromDoc(doc, 512))
  const wt  = await put('wavetable', 'src/Shape.skwerl-wt',
    wavetableFile([{frames: [{kind: 'equation', src: 'sin(x)'}]}]))
  const list = [{src: wav, name: 'Saw'}, {src: wt, name: 'Shape'},
    {src: null, name: 'default'}]
  const h = banked(tableBank, list)

  const refs = await saved(h, list, 'Refs')
  same('a set of references', JSON.parse(await registry.text(refs)).items
    .map(it => Object.keys(it).sort().join('+')), ['name+src', 'name+src',
    'frames+name'])
  const back = await h.readBanks([refs])
  same('...read back carried: audio by hash, a document copied, the default ' +
    'the copy of the set`s', back.map(b => [sort(b.src), b.name,
      b.item ?? null]), [['blob', 'Saw', null], ['doc', 'Shape', null],
      ['doc', 'default', 2]])
  same('...the audio the file`s', back[0].src, `blob:${await blobHash(
    await registry.raw(wav))}`)

  const carried = await saved(h, list, 'Carried', {carry: true})
  same('carried: what they refer to, in the file', JSON.parse(
    await registry.text(carried)).items.map(it => Object.keys(it).sort()
    .join('+')), ['name+wav', 'frames+name', 'frames+name'])
  same('...read back as its audio and items of the copy of it',
    (await h.readBanks([carried])).map(b => [sort(b.src), b.name,
      b.item ?? null]), [['blob', 'Saw', null], ['doc', 'Shape', 1],
      ['doc', 'default', 2]])

  const was = [...await readWavetable(wav), ...await readWavetable(wt)]
  const now = (await readWavetable(carried)).slice(0, 2)
  check('...each playing what it was, sample for sample', now.every((it, i) => {
    const a = tableSamples(it), b = tableSamples(was[i])
    return a.size == b.size && a.data.every((v, j) => v == b.data[j])
  }))
}


// --- Sampler and Convolution Reverb: references to audio, or documents ------
console.log('Sampler')
{
  const sampleBanks = await load('ui/kinds/sample/sampleBanks.js')
  const audio = WaveFile.write([Float32Array.from({length: 4800},
    (_, i) => Math.sin(i / 10))], 48000)
  const src   = await put('sample', 'src/Kick.wav', audio)
  const cut   = {...blankSamp(src, 'Cut', 0.1), edits: null, params: null}
  cut.regions = [{...cut.regions[0], from: 0.02, to: 0.08}]
  const list  = [{src, name: 'Kick', edits: [], params: {}}, cut]
  const h     = banked(sampleBanks, list)

  const refs = await saved(h, list, 'Kit')
  const back = await h.readBanks([refs])
  const kick = `blob:${await blobHash(await registry.raw(src))}`
  same('a reference and a document, read back carried',
    back.map(b => [b.src, b.name, b.regions?.[0]?.from ?? null]),
    [[kick, 'Kick', null], [kick, 'Cut', 0.02]])

  const carried = await saved(h, list, 'KitC', {carry: true})
  check('carried: no file named in it', !JSON.stringify(JSON.parse(
    await registry.text(carried)).items.map(it => it.src)).includes('Kick.wav'))

  const landed = await h.readBanks([carried])
  same('...read back as its audio, by hash', landed.map(b => b.src),
    [kick, kick])
  const bytes = async uri => new Uint8Array(await registry.bytes(uri))
  const orig  = await bytes(src)
  check('...the file\'s own bytes', (await bytes(landed[0].src)).every(
    (v, i) => v == orig[i]) && (await bytes(landed[0].src)).length == orig.length)
  same('...the document\'s regions kept', landed[1].regions[0].from, 0.02)
  same('...and read again, the same files', (await h.readBanks([carried]))
    .map(b => b.src), landed.map(b => b.src))
}


// --- PM-6: references, saved as the presets themselves ----------------------
console.log('PM-6')
{
  const pm6Bank = await load('ui/pm6Bank.js')
  const presets = ['BRASS', 'BELL', 'PAD'].map((name, i) =>
    ({...initPreset(), name, algorithm: i + 3}))
  const file = await put('pm6', 'src/Three.skwerl-pm6', pm6File(presets))
  const h    = banked(pm6Bank, [])
  const list = [...await h.readBanks([file]), {src: null, name: 'INIT'}]

  same('a file of several: a bank a preset of one copy, named as it is',
    list.slice(0, 3).map(b => [sort(b.src), b.src == list[0].src, b.name,
      b.preset]), presets.map((p, preset) => ['doc', true, p.name, preset]))

  const out = await saved(h, [list[2], list[0], list[3]], 'Mine')
  same('saved as the presets themselves', (await readPresets(out))
    .map(p => [p.name, p.algorithm]),
  [['PAD', 5], ['BRASS', 3], ['INIT VOICE', initPreset().algorithm]])
  same('...read back as banks of a copy of it',
    (await h.readBanks([out])).map(b => [sort(b.src), b.name, b.preset]),
    [['doc', 'PAD', 0], ['doc', 'BRASS', 1], ['doc', 'INIT VOICE', 2]])
}


done('bankfiles')
