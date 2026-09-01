// Named value sets, and what a `<name>` in a `choices` list expands to.
//
// The point of the splice is that a set can be EXTENDED and two of them
// COMBINED, so those are what is checked here, along with the two things that
// decide whether the result is stable: a value is added once, and the first
// occurrence fixes the order -- a project stores the value, so a set that
// reordered itself would move what a saved file means.
//
//   node test/enums.js      (regenerate test/.work first: test/build.sh)
import {join} from 'path'
import {WORK} from './harness.js'

const w = p => join(WORK, p)
const {ENUMS, expandChoices, expandSpec} = await import(w('engine/enums.js'))
const {normalizeConfig} = await import(w('engine/portConfig.js'))
const {default: ComponentRegistry} = await import(w('engine/ComponentRegistry.js'))

let failed = 0

const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}` + (detail ? '   ' + detail : ''))
}

const eq = (name, got, want) =>
  check(name, got === want, got === want ? '' : `${want} -> ${got}`)


// ---- what a splice does --------------------------------------------------
{
  check('a list naming no set is left as it arrived',
    expandChoices(['a', 'b']) === null)
  check('and so is anything that is not a list',
    expandChoices(undefined) === null && expandChoices('x') === null)

  const svf = expandChoices(['<svf>']).values
  eq('a set splices in whole', svf.join(), ENUMS.svf.join())

  // The extension case: a component that offers a set plus something of its own
  const off = expandChoices(['off', '<svf>']).values
  eq('an extension keeps its own place', off[0], 'off')
  eq('  with the set behind it',          off.length, svf.length + 1)

  const tail = expandChoices(['<svf>', 'off']).values
  eq('and it may go after just as well', tail[tail.length - 1], 'off')

  // The combining case
  const both = expandChoices(['<notes>', '<svf>']).values
  eq('two sets combine', both.length, ENUMS.notes.values.length + svf.length)

  // A value is added once, whatever names it: two sets may overlap, and the
  // first occurrence is what fixes the order
  eq('a set named twice adds nothing the second time',
    expandChoices(['<svf>', '<svf>']).values.length, svf.length)
  const dup = expandChoices(['lp12', '<svf>']).values
  eq('a literal the set also holds keeps the earlier place', dup[0], 'lp12')
  eq('  and is not repeated', dup.length, svf.length)
}


// ---- labels travel with the set ------------------------------------------
//
// What a value is CALLED where the value is not its own name -- a pitch class
// is 0..11 and reads C..B -- is part of the set, not of the widget over it.
{
  const notes = expandChoices(['<notes>'])
  eq('a set brings what its values are called', notes.labels[1], 'C♯')
  eq('  for every one of them', Object.keys(notes.labels).length, 12)

  check('a set that needs none brings none', !expandChoices(['<svf>']).labels)

  // A spec's own labels are its own remap and win over the set's
  const spec = {choices: ['<notes>'], labels: {0: 'root'}}
  expandSpec(spec)
  eq('a spec keeps its own name for a value', spec.labels[0], 'root')
  eq('  and takes the set`s for the rest',    spec.labels[1], 'C♯')
  eq('  with the values expanded',            spec.choices.length, 12)

  const plain = {choices: ['a', 'b']}
  expandSpec(plain)
  eq('a spec naming no set is untouched', plain.choices.join(), 'a,b')
  check('  and gains no labels', !plain.labels)
}


// ---- a name that is not there, and one that names itself ------------------
{
  let threw = false
  try {expandChoices(['<nosuchset>'])} catch (e) {threw = true}
  check('an unknown set is an error and not an empty list', threw)

  // A set here may name another, so the walk has to survive one that comes
  // back round to itself
  ENUMS._a = ['x', '<_b>']
  ENUMS._b = ['y', '<_a>']

  const got = expandChoices(['<_a>']).values
  eq('a cycle terminates', got.join(), 'x,y')

  delete ENUMS._a
  delete ENUMS._b
}


// ---- every component still offers what it always did ----------------------
//
// The classes were converted to name their sets; nothing about what they OFFER
// was meant to change.  Built through normalizeConfig, which is where the
// expansion happens for a port and for a `controls` setting alike.
{
  let ports = 0, settings = 0, empty = []

  for (const type of Object.keys(ComponentRegistry)) {
    const config = normalizeConfig(ComponentRegistry[type].config)

    for (const side of ['inputs', 'outputs'])
      for (const [port, cfg] of Object.entries(config[side] || {})) {
        if (!cfg.choices) continue
        ports++
        if (!cfg.choices.length || cfg.choices.some(c => /^<.+>$/.test(c)))
          empty.push(`${type}.${port}`)
      }

    for (const c of config.controls || []) {
      if (!c.choices) continue
      settings++
      if (!c.choices.length || c.choices.some(v => /^<.+>$/.test(v)))
        empty.push(`${type}.${c.path?.join('.')}`)
    }
  }

  check(`every declared set resolves (${ports} ports, ${settings} settings)`,
    !empty.length, empty.join(' '))

  // The two that gave up an invented choice list for the port's own range
  for (const type of ['NoteQuantize', 'AutoTune']) {
    const root = normalizeConfig(ComponentRegistry[type].config).inputs.root
    check(`${type}.root stays a stepped range`,
      !root.choices && root.step == 1 && root.max == 11)
    eq(`  carrying what its values read as`, root.labels[11], 'B')
  }
}


console.log(failed ? `\n${failed} check(s) failed` : '\nenums ok')
process.exit(failed ? 1 : 0)
