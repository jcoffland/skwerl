// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What the render worker is given.  A render is a second engine, in a worker of
// its own with no library store, so the graph it gets has to be the whole tree:
// a linked library component is stored as a reference (the project holds its
// face, the library holds what it is made of) and nothing downstream of the
// worker can resolve one.
//
//   node test/render.js
//
// Run test/build.sh first.  The bug this locks down: renderSong sent the
// project's own graph, so every connection into or out of a linked compound was
// dropped on load -- "Failed to add connection ... reading 'outputs'" -- and the
// clip came out missing whatever the library provided.
// A library added is written back once its entries have ids (see
// Libraries.add), and that write wants somewhere to go
import 'fake-indexeddb/auto'
import {join} from 'path'
import {installGlobals, Engine, summarize, WORK} from './lib/harness.js'
import {compound} from './lib/graphs.js'
import {check, done} from './lib/check.js'

await installGlobals()

const {default: libraries, expandRefs} =
  await import(join(WORK, 'engine/Libraries.js'))

const BLOCKS = 100
const clone  = o => JSON.parse(JSON.stringify(o))


// The nested compound of the `compound` graph, published to a library and
// replaced by a reference to it.  A reference keeps the face -- its ports are
// what the project sets values on -- and drops the internals, which is exactly
// the config that reaches an engine with nothing to expand it.
function linked() {
  const graph = clone(compound())
  const inner = graph.components.comp.data.graph.components

  libraries.add({library: 'Test', components: {Shape: clone(inner.inner)}})
  delete inner.inner.data
  inner.inner.ref = {lib: 'Test', name: 'Shape'}

  return graph
}


// Anything the graph could not build says so on the console rather than
// throwing, so that is what has to be watched
async function loudLoad(graph) {
  const said = []
  const log  = console.log
  console.log = (...args) => said.push(args.join(' '))

  try {
    const e = new Engine()
    await e.load(graph)
    return {e, said}

  } finally {console.log = log}
}


// The reference unexpanded: the bug, kept as a check that the test would have
// caught it.  Every wire into or out of the linked compound goes.
{
  const {said} = await loudLoad(linked())
  check('an unexpanded reference drops connections',
    said.some(s => s.startsWith('Failed to add connection')),
    `${said.length} complaint(s)`)
}

// Expanded, as renderSong.prepare does it before the graph is posted
{
  const graph = linked()
  for (const config of Object.values(graph.components))
    check(`expandRefs resolves ${config.type}`, !expandRefs(config).length)

  const {e, said} = await loudLoad(graph)
  check('an expanded reference loads clean', !said.length, said[0] || '')

  // The whole point: what the render runs has to be what plays.  The inlined
  // graph is the suite's own `compound`, checksummed in golden.json.
  const inline = new Engine()
  await inline.load(clone(compound()))

  const want = summarize(inline.run(BLOCKS))
  const got  = summarize(e.run(BLOCKS))

  check('a linked compound renders as its inlined twin', got.sum == want.sum,
    `${want.sum} vs ${got.sum}`)
}

// A reference to something no library holds: the render must not quietly
// produce a clip that is missing it
{
  const graph = linked()
  graph.components.comp.data.graph.components.inner.ref.name = 'Nope'
  check('a missing library component is refused',
    expandRefs(graph.components.comp).length == 1)
}

done('render')
