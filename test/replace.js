// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What can stand in for what (see src/engine/replace.js).  A component
// qualifies on the ports the other one is USING -- wired, or carrying a
// modulation -- plus the category; everything else is what the swap is for.
//
//   node test/replace.js
//
// Run test/build.sh first.
import {join} from 'path'
import {WORK} from './lib/harness.js'
import {check, same, done} from './lib/check.js'

const {usedPorts, canReplace, compKey, replacementsFor} =
  await import(join(WORK, 'engine/replace.js'))
const {configFor} = await import(join(WORK, 'engine/faces.js'))
const {default: ComponentRegistry} =
  await import(join(WORK, 'engine/ComponentRegistry.js'))
const {replaceCommands} = await import(join(WORK, 'engine/Libraries.js'))

const con = (srcID, srcPort, dstID, dstPort) =>
  ({srcID, srcPort, dstID, dstPort})

// Everything that can be added, which is also everything a swap may pick from
const TYPES = Object.keys(ComponentRegistry).map(t => configFor(t))
const byType = t => TYPES.find(c => c.type == t)


console.log('what a component is using')
{
  const comp = configFor('FilterSVF')
  const cons = [con('gen', 'signal', 'f', 'audio'),
    con('f', 'audio', 'out', 'audio'),
    con('gen', 'signal', 'other', 'audio')]     // nothing to do with it

  const used = usedPorts('f', comp, cons)
  same('the wires on it, either side',
    [[...used.ins], [...used.outs]], [['audio'], ['audio']])

  // A depth is the user's setting on a port, so it names one the swap keeps --
  // wired or not, since a wire can be pulled without the depth going with it
  const modded = configFor('FilterSVF')
  modded.inputs.freq.mod = 0.5
  same('...and any input carrying a modulation',
    [...usedPorts('f', modded, cons).ins].sort(), ['audio', 'freq'])

  // A depth of zero does nothing at all (see ui/modSpan.js)
  const zero = configFor('FilterSVF')
  zero.inputs.freq.mod = 0
  same('...but not one with no depth',
    [...usedPorts('f', zero, cons).ins], ['audio'])

  same('a component wired to nothing is using nothing',
    [[...usedPorts('f', comp, []).ins], [...usedPorts('f', comp, []).outs]],
    [[], []])
}


console.log('\nwhat qualifies')
{
  const comp = configFor('FilterSVF')
  const used = usedPorts('f', comp, [con('gen', 'signal', 'f', 'audio'),
    con('f', 'audio', 'out', 'audio')])

  const can = type => canReplace(comp, used, byType(type))

  check('another of the same category with those ports', can('Phaser'))
  check('...however different the rest of it is', can('Compressor'))
  check('not one from another category', !can('Mixer'),
    `${byType('Mixer').cat} vs ${comp.cat}`)
  check('and never itself', !can('FilterSVF'))

  // The ports it is NOT using say nothing either way: that is the whole point
  const bare = usedPorts('f', configFor('FilterSVF'), [])
  check('with nothing wired, every one of its category qualifies',
    TYPES.filter(t => t.cat == comp.cat && compKey(t) != compKey(comp))
      .every(t => canReplace(comp, bare, t)))
}


console.log('\na port that takes no wire is no use')
{
  // `port: false` is a value set on the face and never patched, so a name that
  // resolves to one cannot stand in for a name that was wired
  const comp = configFor('FilterSVF')
  const used = usedPorts('f', comp, [con('gen', 'signal', 'f', 'audio')])

  const valued = {cat: comp.cat, type: 'Fake',
    inputs: {audio: {type: 'audio', port: false}}, outputs: {}}

  check('a wired name against a value-only port', !canReplace(comp, used, valued))

  valued.inputs.audio.port = true
  check('...and the same port once it takes one',
    canReplace(comp, used, valued))
}


console.log('\nthe list a menu shows')
{
  const comp = configFor('FilterSVF')
  const used = usedPorts('f', comp, [con('gen', 'signal', 'f', 'audio'),
    con('f', 'audio', 'out', 'audio')])

  const got = replacementsFor(comp, used, TYPES)

  check('every one of them is in the same category',
    got.length && got.every(r => r.config.cat == comp.cat), `${got.length}`)
  check('...and has the ports that are wired',
    got.every(r => r.config.inputs.audio && r.config.outputs.audio))
  check('...and none of them is the component itself',
    !got.some(r => r.key == compKey(comp)))
  same('sorted by the name each one shows',
    got.map(r => r.label), [...got.map(r => r.label)].sort())

  // A library entry is a component like any other: it stands in by the same
  // rule, and it is told from a class by the entry it refers to
  const lib = {cat: comp.cat, type: 'compound',
    ref: {lib: 'strings', name: 'Electric Guitar', id: 'e-guitar'},
    name: 'Electric Guitar',
    inputs: {audio: {type: 'audio'}}, outputs: {audio: {type: 'audio'}}}

  const withLib = replacementsFor(comp, used, [...TYPES, lib])
  check('a library entry qualifies alongside the classes',
    withLib.some(r => r.key == 'e-guitar'))
  check('...keyed by the entry, not by `compound`',
    compKey(lib) == 'e-guitar', compKey(lib))
}


console.log('\nwhat a swap issues')
{
  const graph = {
    components: {f: {type: 'FilterSVF', name: 'Filter', x: 4, y: 2}},
    connections: [con('gen', 'signal', 'f', 'audio'),
      con('f', 'audio', 'out', 'audio'),
      con('gen', 'signal', 'other', 'audio')],
  }

  const next = {type: 'Phaser', name: 'Phaser', x: 4, y: 2}
  const cmds = replaceCommands(graph, 'f', next, 'replace Filter')

  same('the wires come off with it and go back on', cmds.map(c => c[0]),
    ['begin-block', 'del-comp', 'add-comp', 'add-con', 'add-con', 'end-block'])
  check('...only the ones that were on it',
    cmds.filter(c => c[0] == 'add-con').length == 2)
  check('...and under the same id',
    cmds.find(c => c[0] == 'add-comp')[1].id == 'f')

  // The bug this rule exists for: a name defaults to the class's or the
  // library entry's, so carrying the old one leaves a Phaser called Filter
  check('the replacement wears its OWN name',
    cmds.find(c => c[0] == 'add-comp')[1].config.name == 'Phaser',
    cmds.find(c => c[0] == 'add-comp')[1].config.name)

  // Room for a bigger one has to be made inside the same block, or an undo
  // puts the component back and leaves its neighbours where they were pushed
  const room = replaceCommands(graph, 'f', next, 'replace Filter',
    [['mov-comps', {b: {startX: 6, startY: 2, endX: 8, endY: 2}}]])

  same('...after whatever had to make room for it, in the same block',
    room.map(c => c[0]).slice(0, 3), ['begin-block', 'mov-comps', 'del-comp'])
}


done('replace')
