// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import registry, {KINDS, format} from './MediaRegistry.js'
import WaveFile from '../algo/WaveFile.js'

// Bringing a file in from the desktop.  The extension names the kind, with one
// exception: a wavetable and a sample are both WAVs.  A Serum-style table
// declares its frame size in a `clm ` chunk, so that is what tells them apart
// when nothing else does -- dropping onto a branch of the tree says which kind
// you meant, and wins.
//
// Only `.wav` is ever ambiguous, so only `.wav` is opened to find out: an mp3
// or an m4a names one kind and is imported on its extension alone.

export const ACCEPT =
  [...new Set(Object.values(KINDS).flatMap(k => k.exts))].join(',')


const extOf = name => {
  const at = name.lastIndexOf('.')
  return at < 0 ? '' : name.slice(at).toLowerCase()
}


const kindsFor = ext =>
  Object.entries(KINDS).filter(([, k]) => k.exts.includes(ext)).map(([n]) => n)


async function wavKind(file) {
  try {
    const {chunks} = WaveFile.parse(await file.arrayBuffer())
    return chunks['clm '] ? 'wavetable' : 'sample'

  } catch (e) {
    return 'sample'
  }
}


// What a file becomes, or null if nothing here holds it
export async function fileKind(file) {
  const kinds = kindsFor(extOf(file.name))

  if (kinds.length < 2) return kinds[0] ?? null
  return wavKind(file)
}


// Import one file into the user's library, under `dir`.  `kind` overrides what
// the file looks like, which is how dropping onto a branch works.  Null means
// an overwrite was declined (see MediaRegistry.put).
export async function importFile(file, kind = null, dir = '') {
  kind ??= await fileKind(file)
  if (!kind) throw new Error('Unsupported file type')

  const path = (dir ? `${dir}/` : '') + file.name
  const data = KINDS[kind].text ? await file.text()
    : new Blob([await file.arrayBuffer()], {type: file.type})

  if (!await registry.put(kind, path, data)) return null

  return format('user', kind, path)
}


// Import a drop or a file-input selection.  Reports per file so one bad one
// does not lose the rest.  Returns {added, errors}.
export async function importFiles(files, kind = null, dir = '') {
  const added = [], errors = []

  for (const file of files)
    try {
      const uri = await importFile(file, kind, dir)
      if (uri) added.push(uri)

    } catch (e) {errors.push(`${file.name}: ${e.message}`)}

  return {added, errors}
}
