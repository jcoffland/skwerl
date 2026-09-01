// Designed faces against the classes they design.
//
// A face file is written by the editor and then left alone while the class goes
// on changing (see src/engine/faces.js).  What it says has to keep meaning
// something: an element naming a port that has been renamed away draws a
// control over nothing, and nothing at runtime would say so -- the face simply
// comes out missing a knob.
//
// So the same rule the help drift test uses (test/help.js): a name a file uses
// that the class does not have is a failure, caught here rather than by looking
// at the component and wondering.
//
// A port with no element of its own is only REPORTED.  It is not broken -- it
// still has its dot, and the inspector lists every control a component declares
// whether the face shows it or not (see components/CompControls.vue) -- but it
// is the thing to look at after adding a port to a component whose face was
// designed before it.
//
//   node test/facedrift.js      (regenerate test/.work first: test/build.sh)
import {readdirSync, readFileSync, existsSync} from 'fs'
import {join, dirname}    from 'path'
import {fileURLToPath}    from 'url'
import {WORK}             from './harness.js'

const here  = dirname(fileURLToPath(import.meta.url))
const FACES = join(here, '..', 'src', 'faces')

const {default: ComponentRegistry} =
  await import(join(WORK, 'engine/ComponentRegistry.js'))
const {ctrlKind} = await import(join(WORK, 'engine/autoFace.js'))

let failed = 0
const notes = []

const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}` + (detail ? '   ' + detail : ''))
  return ok
}


// A decoration binds nothing and holds nothing, so there is no name on it to
// have drifted (see Compound.DECORATIONS)
const DECOR = ['panel', 'label', 'icon', 'comment']

const files = existsSync(FACES)
  ? readdirSync(FACES).filter(f => f.endsWith('.json')) : []

console.log(`  ${files.length} designed face(s)`)

for (const file of files) {
  const type = file.replace(/\.json$/, '')
  const klass = ComponentRegistry[type]

  if (!check(`${type} is a component`, !!klass)) continue

  let face = null
  try {face = JSON.parse(readFileSync(join(FACES, file), 'utf8'))}
  catch (e) {check(`${type} parses`, false, e.message); continue}

  check(`${type} holds a list of elements`, Array.isArray(face.ui))
  if (!Array.isArray(face.ui)) continue

  check(`${type} was laid out at a size`,
    0 < face.width && 0 < face.height, `${face.width}x${face.height}`)

  // Built the way an instance of it is, so a grown component is compared
  // against the strips it actually holds
  const config = klass.config
  const has = {
    input:  new Set(Object.keys(config.inputs  || {})),
    output: new Set(Object.keys(config.outputs || {})),
    state:  new Set(Object.keys(config.state   || {})),
  }

  // A strip's ports are named per strip and the file was written at whatever
  // count it was written at, so a name ending in a digit is checked against the
  // family it belongs to instead (see engine/helpRef.js, specKey)
  const known = (dir, name) =>
    has[dir].has(name) ||
    (klass.strip && has[dir].has(name.replace(/\d+$/, '0')))

  const gone = []
  const seen = new Set()

  for (const el of face.ui) {
    if (DECOR.includes(el.ui)) continue

    for (const dir of ['input', 'output', 'state']) {
      const name = el[dir]
      if (name == undefined) continue

      seen.add(`${dir}:${name}`)
      if (!known(dir, name)) gone.push(`${dir} ${name}`)
    }
  }

  check(`${type} names only what the class has`, !gone.length, gone.join(', '))

  // ...and what the class has that the face never got round to showing
  for (const [name, cfg] of Object.entries(config.inputs || {}))
    if (ctrlKind(cfg) && !seen.has(`input:${name}`))
      notes.push(`${type}.${name} has no control on its face`)

  for (const [name, spec] of Object.entries(config.state || {}))
    if (spec?.ui && !seen.has(`state:${name}`))
      notes.push(`${type}.${name} has no view on its face`)
}

if (notes.length) {
  console.log(`\n  ${notes.length} thing(s) the face does not show:`)
  for (const n of notes) console.log(`    ${n}`)
}

console.log(failed ? `\n${failed} check(s) failed` : '\nface drift ok')
process.exit(failed ? 1 : 0)
