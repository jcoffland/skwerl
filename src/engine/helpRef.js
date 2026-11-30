// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Where a help text lives, said as a string the UI can turn into a file and a
// section: `<who>:<section>.<name>`, and `<who>:` for the component itself.
//
//   AutoTune:input.audio            src/help/en/AutoTune.md, `## input.audio`
//   lib/strings/Electric Guitar:    that entry's own file, its opening text
//
// No help TEXT is ever stored in a component, and no ref is either: a class is
// named by its type and a library entry by its reference, both of which the
// config already carries.  What a compound's face inherits is worked out live
// (see CompoundMap.helpChain), so an element carries a copy of nothing.
//
// A face element may still hold text outright -- that is an override, and the
// one thing a user-authored compound has nowhere else to put (see elHelp).
//
// The parts of the UI that are not components -- a toolbar, a menu, the status
// bar -- answer to refs of the same shape under a `ui/` area, worked out from
// where they are declared rather than from a config (see help/uiRef.js).

import {baseName} from './portConfig.js'


// Which file answers for a component.  A local compound has no file: it is one
// project's own, so anything said about it is said on the compound itself.
//
// A class may name ANOTHER class's file with `helpAs`, and that is the whole of
// what a variant needs: an EQ4 is an EQ with four bands, answering to the same
// port names and the same controls, so it is documented once rather than in two
// files to keep in step (see audio/EQ4.js).
// A copy of a library entry answers as the entry does, found by its id --
// through Libraries, which says how (see namesBy): this module is the
// worker's too, and the worker has no libraries and shows no help.
let names = () => null
export const namesBy = fn => names = fn

export const helpWho = (config, ref = config?.ref ?? names(config?.from?.id)) =>
  ref?.lib ? `lib/${ref.lib}/${ref.name}`
    : config?.type == 'compound' ? null : config?.helpAs ?? config?.type


// Which section of it, by the element's name.  A port created on demand keys off
// the name its class gave the family rather than its own numbered one, so one
// section documents every strip (see `base` in strips.js).
export const helpKey = (dir, name) => `${dir}.${name}`

// A built config carries the family on the port as `base`; a CLASS config still
// has the family itself, `audio#`, since its strips do not exist yet.  Both
// answer to the same section.
export const specKey = (dir, name, spec) =>
  helpKey(dir, spec?.base ?? baseName(name))


// Every section a component can answer to: itself, then each port and element
// under the name its family shares.  What is written about a component is
// written against this list, and both the drift test and the coverage tool
// check the files against it (see test/help.js, scripts/HelpCheck.js).
export function helpKeys(config) {
  const keys = ['']

  for (const [dir, map] of [['input', config?.inputs],
    ['output', config?.outputs], ['state', config?.state]])
    for (const [name, spec] of Object.entries(map || {})) {
      // A name a `#` family also produces is an OVERRIDE of that one strip and
      // not a port of its own -- an Input Select's `in0` carries the bypass --
      // so it answers to the family's section rather than asking for one of its
      // own (see strips.js, applyStrips).
      const family = String(name).replace(/\d+$/, '#')
      if (family != name && map[family]) continue

      keys.push(specKey(dir, name, spec))
    }

  return [...new Set(keys)]
}


// The pair, as a ref.  Null where nothing answers, which is what a chain of
// candidates skips (see helpChain).
export const helpRef = (config, key = '') => {
  const who = helpWho(config)
  return who ? `${who}:${key}` : null
}


// Split one back into the file it names and the section in it
export const splitRef = ref => {
  const at = ref.lastIndexOf(':')
  return {who: ref.slice(0, at), key: ref.slice(at + 1)}
}


// Which of `inputs`, `outputs` or `state` a section name reads from
export const dirMap = {input: 'inputs', output: 'outputs', state: 'state'}
