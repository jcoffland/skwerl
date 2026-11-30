// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What is still undocumented, and what documents nothing.
//
//   node scripts/HelpCheck.js              what is missing
//   node scripts/HelpCheck.js --all        every component, documented or not
//   node scripts/HelpCheck.js AutoTune Curve      only these
//
// Run test/build.sh first.
//
// Help lives outside the components it is about (src/help/<lang>/, see
// docs/Audio_Component_Interface.md), and nothing in the app says a text is
// missing: an element with none simply reads as having nothing to say.  So this
// is where the gap is visible.  It reports both directions --
//
//  - a component, port or element with nothing written about it
//  - a section that answers to no element, which is what a rename leaves
//    behind.  test/help.js FAILS on these; here they are listed in context.
//
// Every shipped library entry is checked too, against its own file
// (src/help/<lang>/lib/<library>/<entry>.md), since a compound published to a
// library is a component like any other as far as a reader is concerned.
//
// ...and the parts of the UI that are not components at all -- a toolbar, a
// menu, the status bar.  Those declare their refs where they are used, so what
// they could say is read back out of the source (see test/lib/uiRefs.js).
import {readFileSync, readdirSync, existsSync, statSync} from 'fs'
import {fileURLToPath} from 'url'
import {dirname, join, relative} from 'path'
import {installGlobals, WORK} from '../test/lib/harness.js'
import {collectUIRefs, declared} from '../test/lib/uiRefs.js'

const here = dirname(fileURLToPath(import.meta.url))
const ROOT = join(here, '..')

const args = process.argv.slice(2)
const flag = name => args.includes(`--${name}`)
const only = args.filter(a => !a.startsWith('--'))

const LANG = 'en'
const HELP = join(ROOT, 'src/help', LANG)
const LIBS = join(ROOT, 'media/libraries')

await installGlobals()

const {parseHelp}   = await import(join(ROOT, 'src/help/parse.js'))
const {helpKeys}    = await import(join(WORK, 'engine/helpRef.js'))
const {default: registry} = await import(join(WORK, 'engine/ComponentRegistry.js'))


// What one component could say, and what it does say.  A strip's ports are
// counted once, under the name its family shares: one section documents every
// lane of a Lanes, and the class declares that family itself (see
// specKey).
const report = (who, config) => {
  const keys = new Set(helpKeys(config))

  const path = join(HELP, `${who}.md`)
  const help = existsSync(path) ? parseHelp(readFileSync(path, 'utf8')) : null

  const has     = new Set(Object.keys(help ?? {}))
  const missing = [...keys].filter(k => !has.has(k))
  const orphan  = [...has].filter(k => !keys.has(k))

  return {who, name: config.name ?? who, file: !!help,
    keys: keys.size, said: keys.size - missing.length, missing, orphan}
}


const rows = []

for (const [type, klass] of Object.entries(registry)) {
  if (only.length && !only.includes(type)) continue
  let config
  try {config = klass.config} catch (e) {continue}

  // A class that borrows another's file has nothing of its own to write, and a
  // row for it would count that file twice (see helpRef.helpWho)
  if (config && !config.helpAs) rows.push(report(type, config))
}

// The shipped libraries, read as files: an entry's face declares its ports and
// elements exactly as a class config does
for (const file of existsSync(LIBS) ? readdirSync(LIBS) : []) {
  if (!file.endsWith('.skwerl-lib')) continue
  const lib = JSON.parse(readFileSync(join(LIBS, file), 'utf8'))

  for (const [name, entry] of Object.entries(lib.components || {})) {
    const who = `lib/${lib.library}/${name}`
    if (only.length && !only.includes(who) && !only.includes(name)) continue
    rows.push(report(who, {...entry, name}))
  }
}

rows.sort((a, b) => a.who.localeCompare(b.who))


// A key as it reads in a report: `` is the component itself, and saying so is
// clearer than a blank
const label = k => k || '(the component)'

const wrap = (keys, indent = 6) => {
  const out = []
  let line  = ' '.repeat(indent)

  for (const k of keys) {
    const s = label(k) + '  '
    if (78 < line.length + s.length) {out.push(line); line = ' '.repeat(indent)}
    line += s
  }

  return [...out, line].join('\n')
}


for (const r of rows) {
  const done = !r.missing.length
  if (done && !r.orphan.length && !flag('all')) continue

  const mark = !r.file ? 'nothing written' : done ? 'complete' : ''
  console.log(`${r.who.padEnd(28)} ${String(r.said).padStart(3)}/${r.keys}` +
    (mark ? `   ${mark}` : ''))

  // What a component with nothing written is missing is its whole face, which
  // is a wall of text across 70 of them -- so the list comes out when it is
  // this component that is being asked about, or everything is
  if (r.missing.length && (r.file || only.length || flag('all')))
    console.log(wrap(r.missing))
  for (const k of r.orphan)
    console.log(`      ${label(k)} -- documents nothing on this component`)
}


// The UI: an area is a file, and what it could say is what the source asks
// for.  A ref built from a variable has no name here, only a kind, so its
// sections cannot be counted -- what IS reported is the refs written out in
// full with nothing answering them, which is the half a writer can act on.
const uiRows = []

for (const [area, refs] of Object.entries(collectUIRefs(join(ROOT, 'src')))) {
  if (only.length && !only.includes(area) && !only.includes(`ui/${area}`))
    continue

  const path = join(HELP, 'ui', `${area}.md`)
  const help = existsSync(path) ? parseHelp(readFileSync(path, 'utf8')) : null
  const has  = new Set(Object.keys(help ?? {}))

  const missing = [...refs.keys].filter(k => !has.has(k)).sort()
  const orphan  = [...has].filter(k => !declared(refs, k))

  uiRows.push({area, file: !!help, keys: refs.keys.size,
    said: refs.keys.size - missing.length, open: refs.kinds.size,
    missing, orphan})
}

uiRows.sort((a, b) => a.area.localeCompare(b.area))

if (uiRows.length) console.log('\nthe UI')

for (const r of uiRows) {
  const done = !r.missing.length
  if (done && !r.orphan.length && !flag('all')) continue

  const mark = !r.file ? 'nothing written' : done ? 'complete' : ''
  console.log(`ui/${r.area.padEnd(25)} ${String(r.said).padStart(3)}/${r.keys}` +
    (mark ? `   ${mark}` : ''))

  if (r.missing.length) console.log(wrap(r.missing))
  for (const k of r.orphan)
    console.log(`      ${label(k)} -- nothing in the UI declares it`)
}


// The totals, which is the number worth watching
const sum = (f) => rows.reduce((n, r) => n + f(r), 0)
const keys = sum(r => r.keys), said = sum(r => r.said)
const files = rows.filter(r => r.file).length
const orphans = sum(r => r.orphan.length)

console.log(`\n${rows.length} components, ${files} with a file`)
console.log(`${keys} sections possible, ${said} written ` +
  `(${(100 * said / keys).toFixed(0)}%)`)
if (orphans) console.log(`${orphans} section(s) document nothing -- test/help.js fails on these`)

const uiKeys = uiRows.reduce((n, r) => n + r.keys, 0)
const uiSaid = uiRows.reduce((n, r) => n + r.said, 0)
const uiFiles = uiRows.filter(r => r.file).length

if (uiRows.length) {
  console.log(`\n${uiRows.length} UI areas, ${uiFiles} with a file`)
  console.log(`${uiKeys} named sections asked for, ${uiSaid} written ` +
    `(${(100 * uiSaid / uiKeys).toFixed(0)}%)`)
}
