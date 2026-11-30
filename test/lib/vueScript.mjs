// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The `.vue` files a test calls the methods of, as their `<script>` blocks;
// any other as an empty component, which is all an import of one as a child
// is to something that draws nothing.  Node has no loader for single-file
// components, and a template is of no use to a test of methods anyway.  Over
// test/build.sh's mirror.
//
//   import {register} from 'node:module'
//   register('./lib/vueScript.mjs', import.meta.url,
//     {data: ['ui/kinds/note/NoteEditor.vue']})
//
// ...before the first import that reaches a `.vue`.
import {readFile} from 'node:fs/promises'

let real = []

export function initialize(data = []) {real = data}


export async function load(url, context, next) {
  if (!url.endsWith('.vue')) return next(url, context)

  const code = real.some(p => url.endsWith(p))
    ? (await readFile(new URL(url), 'utf8'))
      .match(/<script[^>]*>([\s\S]*?)<\/script>/)?.[1]
    : null

  return {format: 'module', shortCircuit: true,
    source: code ?? 'export default {}'}
}
