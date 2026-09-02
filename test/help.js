// The help files, and what finds them.
//
// Help lives outside the components it is about (src/help/en/*.md), so the two
// can drift: a port renamed leaves its section documenting nothing, and a
// section misspelled never shows.  Neither is visible from the app -- an
// element with no help simply says so -- which is what this is for.
//
// The other half is inheritance.  A compound's face element says nothing of its
// own: it answers with the nearest thing said between it and the leaf, and that
// walk has to survive a library entry in the middle and an override at any
// depth (see CompoundMap.helpChain).
//
//   node test/help.js       (regenerate test/.work first: test/build.sh)
import {join, dirname, relative} from 'path'
import {readdirSync, readFileSync, statSync} from 'fs'
import {fileURLToPath} from 'url'
import {installGlobals, Engine, WORK} from './harness.js'
import {collectUIRefs, declared} from './uiRefs.js'

const w    = p => join(WORK, p)
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const HELP = join(ROOT, 'src/help/en')

const {parseHelp} = await import(join(ROOT, 'src/help/parse.js'))
const {helpKeys} = await import(w('engine/helpRef.js'))
const {elHelp}   = await import(w('components/uiElement.js'))
const {faceElement} = await import(w('engine/Compound.js'))
const {default: Patch}    = await import(w('engine/Patch.js'))
const {default: registry} = await import(w('engine/ComponentRegistry.js'))
const {default: libraries, expandRefs} = await import(w('engine/Libraries.js'))

await installGlobals()

let failed = 0

const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}` + (detail ? `   ${detail}` : ''))
}

const same = (name, got, want) => {
  const a = JSON.stringify(got), b = JSON.stringify(want)
  check(name, a === b, a === b ? '' : `${b} -> ${a}`)
}


// Every .md under src/help/en, by the `who` it answers for
const files = []
const walk = dir => {
  for (const e of readdirSync(dir)) {
    const path = join(dir, e)
    if (statSync(path).isDirectory()) walk(path)
    else if (e.endsWith('.md'))
      files.push({who: relative(HELP, path).replace(/\.md$/, ''), path})
  }
}
walk(HELP)


// Which sections a component can answer to, with the ports every strip brings
// -- one strip is enough, since they all key off the same base (see specKey)
const classKeys = klass => new Set([...helpKeys(klass.config),
  ...(klass.strip ? helpKeys(klass.strip(1)) : [])])


console.log('a file is split on the headings that name an element')
{
  const help = parseHelp([
    'What this component is.',
    '',
    '## Why it warbles',        // prose, not a section: it names no element
    'Because of the boundary.',
    '',
    '## input.audio',
    'The audio to tune.',
    '',
    '## state.trace',
    'Where the note went.',
  ].join('\n'))

  same('the opening text is the component', help[''],
    'What this component is.\n\n## Why it warbles\nBecause of the boundary.')
  same('a section is its element\'s', help['input.audio'],
    'The audio to tune.')
  same('...and the next one ends it', help['state.trace'],
    'Where the note went.')
}


console.log('\nhelp files name what they document')
{
  let sections = 0

  for (const {who, path} of files) {
    const help = parseHelp(readFileSync(path, 'utf8'))
    sections += Object.keys(help).length

    if (who.startsWith('lib/')) continue        // a library entry, checked below
    if (who.startsWith('ui/'))  continue        // a part of the UI, checked below

    const klass = registry[who]
    if (!klass) {check(`${who} is a component`, false, 'no such class'); continue}

    const keys = classKeys(klass)
    for (const key of Object.keys(help))
      if (!keys.has(key))
        check(`${who}: ${key || '(the component)'}`, false,
          'nothing on the component answers to it')
  }

  check(`${files.length} files, ${sections} sections, every one addressable`,
    !failed)
}


// A list item is ONE source line: renderMarkdown closes the list on anything
// that is not another item, so a wrapped bullet turns the rest of the sentence
// into a paragraph and the bullets either side into two lists.  Easy to write,
// invisible until it is rendered, so it is checked here.
console.log('\na list item fits on one line')
{
  const ITEM = /^(\s*)([-*+]|\d+[.)])\s+/
  let wrapped = 0

  for (const {who, path} of files) {
    const lines = readFileSync(path, 'utf8').split('\n')

    for (let i = 0; i < lines.length - 1; i++) {
      const next = lines[i + 1]
      if (!ITEM.test(lines[i]) || !next.trim() || ITEM.test(next)) continue
      wrapped++
      check(`${who}:${i + 2}`, false, `wraps: ${next.trim().slice(0, 40)}...`)
    }
  }

  if (!wrapped) check(`no wrapped bullets in ${files.length} files`, true)
}


// Every ref the UI declares, read back out of the source (see test/uiRefs.js)
const areas = collectUIRefs(join(ROOT, 'src'))


console.log('\nthe UI names what it documents')
{
  let sections = 0

  for (const {who, path} of files) {
    if (!who.startsWith('ui/')) continue

    const area = areas[who.slice(3)]
    const help = parseHelp(readFileSync(path, 'utf8'))
    sections  += Object.keys(help).length

    if (!area) {
      check(`${who} is declared somewhere`, false, 'no v-help names this file')
      continue
    }

    for (const key of Object.keys(help))
      if (!declared(area, key))
        check(`${who}: ${key}`, false, 'nothing in the UI declares it')
  }

  check(`${sections} UI sections, every one declared`, !failed)
}


console.log('\nwhat a class element asks for')
{
  const at = registry.AutoTune.config
  at.type  = 'AutoTune'
  const el = name => at.ui.find(e => (e.state ?? e.input ?? e.output) == name)

  same('a port element asks for its port', elHelp(at, el('retune')),
    [{ref: 'AutoTune:input.retune'}])
  same('a view asks for its own name', elHelp(at, el('trace')),
    [{ref: 'AutoTune:state.trace'}])
  same('an override on the element wins outright',
    elHelp(at, {...el('trace'), help: 'Ours.'}), [{text: 'Ours.'}])

  // A port a strip created keys off the family's name, so one section
  // documents every lane (see strips.js)
  const seq = registry.BeatSeq
  const cfg = {...seq.config, type: 'BeatSeq', ...seq.strip(3)}
  same('a strip port asks for its base',
    elHelp(cfg, {output: 'gate3', ui: 'port'}), [{ref: 'BeatSeq:output.gate'}])
}


console.log('\nwhat a compound face inherits')
{
  const compound = (inner, ref) => ({
    type: 'compound', name: 'Tuner', width: 4, height: 3, ...(ref ? {ref} : {}),
    inputs: {}, outputs: {}, state: {}, ui: [],
    data: {graph: {components: inner, connections: []}},
  })

  // As the app does it: a library reference is expanded, at any depth, before
  // the engine ever sees it (see App.loadProject)
  const load = async config => {
    const c = JSON.parse(JSON.stringify(config))
    expandRefs(c)

    const e = new Engine()
    await e.load({components: {c}, connections: []})
    return e.graph.graph.components.c
  }

  const at   = registry.AutoTune.config
  const elOf = name => at.ui.find(e => (e.state ?? e.input ?? e.output) == name)

  // A knob and the keys, dragged onto a face as the editor does it
  const build = c => {
    for (const [i, pick] of ['retune', 'degrees'].entries()) {
      const src = elOf(pick)
      Patch.apply(c, faceElement(c, {id: 'at', port: pick, kind: 'control',
        ui: src, w: 40, h: 40}, {x: 0, y: i * 50}).patch)
    }
    return c
  }

  const local = build(compound({at: {type: 'AutoTune', x: 0, y: 0}}))
  const face  = await load(local)

  same('a face element asks the leaf\'s class',
    elHelp(face, face.ui[0]), [{ref: 'AutoTune:input.retune'}])
  same('  and a view of the whole component asks for the component',
    elHelp(face, face.ui[1]), [{ref: 'AutoTune:state.degrees'}])

  // ...through a library entry, which has docs of its own: its file is asked
  // first, and the leaf's is still there behind it
  libraries.store = () => {}
  libraries.libs  = {strings: {name: 'strings', components: {}}}
  libraries.publish('strings', 'Guitar', local)

  const inst = await load({type: 'compound',
    ref: {lib: 'strings', name: 'Guitar'}, x: 0, y: 0})

  same('a library instance asks its entry first, then the leaf',
    elHelp(inst, inst.ui[0]),
    [{ref: 'lib/strings/Guitar:input.retune'}, {ref: 'AutoTune:input.retune'}])

  // ...and an override anywhere on the way down ends the chain there: the
  // nearest thing said about the element is the answer
  const entry = libraries.libs.strings.components.Guitar
  entry.ui[0].help = 'How hard the string is plucked.'

  const over = await load({type: 'compound',
    ref: {lib: 'strings', name: 'Guitar'}, x: 0, y: 0})

  same('an override inside the entry reaches the instance',
    elHelp(over, over.ui[0]), [{text: 'How hard the string is plucked.'}])

  // ...and one level further out: a compound holding that instance
  const outer = compound({g: {type: 'compound',
    ref: {lib: 'strings', name: 'Guitar'}, x: 0, y: 0}})
  Patch.apply(outer, faceElement(outer, {id: 'g', port: 'retune',
    kind: 'control', ui: {input: 'retune', ui: 'knob'}, type: 'scalar',
    w: 40, h: 40}, {x: 0, y: 0}).patch)

  const nested = await load(outer)
  same('a compound over it inherits that override, not the leaf\'s',
    elHelp(nested, nested.ui[0]), [{text: 'How hard the string is plucked.'}])

  // ...and its own override wins over that one
  nested.ui[0].help = 'Ours.'
  same('  unless it says something itself',
    elHelp(nested, nested.ui[0]), [{text: 'Ours.'}])
}


console.log('\nnothing is stored')
{
  const {faceStrip} = await import(w('engine/CompoundMap.js'))
  const face = {type: 'compound', inputs: {}, outputs: {}, state: {},
    ui: [], _help: {'input.x': [{ref: 'A:input.x'}]},
    data: {graph: {components: {}, connections: []}}}

  const saved = JSON.parse(JSON.stringify(faceStrip(face),
    (k, v) => k.startsWith('_') ? undefined : v))

  check('a save drops the resolved chain', saved._help == undefined)
}


console.log(failed ? `\nhelp: ${failed} FAILED` : '\nhelp ok')
process.exit(failed ? 1 : 0)
