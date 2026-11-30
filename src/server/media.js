// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import fs   from 'fs'
import path from 'path'

// The media root and what lives in it, shared by the dev server
// (MediaServer.js), the build (BuildMedia.js) and the table generator.  The
// tree is large and mostly unversioned, so SKWERL_MEDIA can point it elsewhere;
// each kind maps to one subdirectory and nothing else is reachable.
//
// `recording` is a user-only kind and has no directory here.

export const KINDS = {
  // A kind may hold more than one FORMAT, and `wavetable` holds two: a .wav
  // table and a `.skwerl-wt` frame document, which are the same thing to go
  // looking for (see src/engine/MediaRegistry.js).  So the content type follows
  // the EXTENSION and not the kind.
  wavetable: {dir: 'wavetables', exts: ['.wav', '.skwerl-wt']},
  sample:    {dir: 'samples',    exts: ['.wav', '.flac']},
  curve:     {dir: 'curves',     exts: ['.skwerl-curve']},
  seq:       {dir: 'seqs',       exts: ['.skwerl-seq']},
  lanes:     {dir: 'lanes',      exts: ['.skwerl-lanes']},
  midi:      {dir: 'midi',       exts: ['.mid']},
  project:   {dir: 'projects',   exts: ['.skwerl']},
  library:   {dir: 'libraries',  exts: ['.skwerl-lib']},
  pm6:       {dir: 'pm6',        exts: ['.skwerl-pm6', '.syx']},
  nes:       {dir: 'nes',        exts: ['.skwerl-nes', '.fti', '.ftm']},
  dmc:       {dir: 'dmc',        exts: ['.dmc']},
}

const MIME = {'.wav': 'audio/wav', '.flac': 'audio/flac', '.mid': 'audio/midi',
  '.dmc': 'application/octet-stream', '.fti': 'application/octet-stream',
  '.ftm': 'application/octet-stream'}

export const mimeOf = file =>
  MIME[path.extname(file).toLowerCase()] ?? 'application/json'

export const ROOT = process.env.SKWERL_MEDIA ||
  path.join(process.cwd(), 'media')

export const kindRoot = kind => path.resolve(ROOT, KINDS[kind].dir)


// Confine a request to one kind's directory
export function resolve(kind, rel) {
  if (!KINDS[kind]) return null

  const base = kindRoot(kind)
  const full = path.resolve(base, rel)

  return full == base || full.startsWith(base + path.sep) ? full : null
}


function walk(base, rel, exts, out) {
  let entries
  try {entries = fs.readdirSync(path.join(base, rel), {withFileTypes: true})}
  catch (e) {return}

  for (const e of entries) {
    if (e.name.startsWith('.')) continue
    const r = rel ? `${rel}/${e.name}` : e.name

    if (e.isDirectory()) walk(base, r, exts, out)
    else if (exts.includes(path.extname(e.name).toLowerCase())) {
      const st = fs.statSync(path.join(base, r))
      out.push({path: r, size: st.size, mtime: Math.round(st.mtimeMs)})
    }
  }
}


// [{path, size, mtime}], sorted, paths relative to the kind's root
export function list(kind) {
  const base  = kindRoot(kind)
  const files = []

  walk(base, '', KINDS[kind].exts, files)
  files.sort((a, b) => a.path.localeCompare(b.path))

  return {kind, root: base, files}
}


// `*` matches within a path segment, `**` across them
const globRe = glob => new RegExp('^' + glob
  .replace(/[.+^${}()|[\]\\]/g, '\\$&')
  .replace(/\*\*/g, '\0')
  .replace(/\*/g, '[^/]*')
  .replace(/\0/g, '.*') + '$')


// Which files a build includes: media/shipped.json holds globs keyed by the
// directory they live in, since a developer's tree carries gigabytes that must
// not be copied into dist.  A directory with no entry ships nothing.
export function shipped() {
  const file = path.join(ROOT, 'shipped.json')
  let globs  = {}

  try {globs = JSON.parse(fs.readFileSync(file, 'utf8'))}
  catch (e) {console.log(`media: no ${file}, shipping nothing`)}

  const known = new Set(Object.values(KINDS).map(k => k.dir))
  for (const dir of Object.keys(globs))
    if (!known.has(dir)) console.log(`media: shipped.json: unknown "${dir}"`)

  const out = {}

  for (const [kind, spec] of Object.entries(KINDS)) {
    const res = (globs[spec.dir] || []).map(globRe)
    out[kind] = list(kind).files.filter(f => res.some(re => re.test(f.path)))
  }

  return out
}
