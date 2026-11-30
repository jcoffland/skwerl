// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Every colour the editors, the lanes and the clips are drawn in comes from
// ui/theme.js, canvas and CSS alike (see docs/Clip_Kinds.md).  About sixteen
// modules wrote colours of their own, and the same thing was drawn one way in
// one editor and another way in the next.
//
//   node test/theme.js
import {readdirSync, readFileSync, statSync} from 'fs'
import {join, dirname, relative} from 'path'
import {fileURLToPath} from 'url'
import {check, done} from './lib/check.js'

const src  = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')
const DIRS = ['ui/kinds', 'ui/lanes', 'ui/editor']
const ALSO = ['components/MediaPreview.vue']

// A colour written out: #rgb to #rrggbbaa, or a CSS colour function with
// numbers in it.  One built from tokens -- `rgb(${r}, ...)` -- is arithmetic on
// the theme, not a colour of its own.
const COLOUR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\((?!\$\{)/g

const files = dir => readdirSync(dir).flatMap(e => {
  const p = join(dir, e)
  return statSync(p).isDirectory() ? files(p)
    : /\.(js|vue)$/.test(e) ? [p] : []
})

const found = []
for (const f of [...DIRS.flatMap(d => files(join(src, d))),
  ...ALSO.map(f => join(src, f))])
  readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
    // What a comment says about a colour is not one
    const code = line.replace(/(^|\s)\/\/.*$/, '')
    for (const m of code.matchAll(COLOUR))
      found.push(`${relative(src, f)}:${i + 1} ${m[0]}`)
  })

check('no colour is written anywhere but ui/theme.js', !found.length,
  found.slice(0, 40).join('\n  ') + (40 < found.length
    ? `\n  ...and ${found.length - 40} more` : ''))

done('theme')
