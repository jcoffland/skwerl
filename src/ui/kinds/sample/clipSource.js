// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import PagedDoc     from '../../../engine/PagedDoc.js'
import {PagedSource} from './samplePeaks.js'
import {cacheOf, buildCache} from '../../../engine/SampleCache.js'
import {paramsOf}    from '../../../algo/sampleParams.js'

// Opening a clip that is too long to decode, for whichever view is drawing it.
//
// Two are: the library's wave editor, and the plot on a component holding a
// sample longer than it can keep (see SampleEditor.openPaged, SampleFace).
// Both want the same three things -- the cache, a document over its pages, and
// a source that draws from the envelope beside them -- so both ask here.
//
// The cache is keyed by uri, so the two share it: opening a clip in the editor
// leaves the Sampler's already built, and the other way round (see SampleCache).

export async function openPagedClip(uri, {params, onProgress, onReady} = {}) {
  const {key, store} = await cacheOf(uri)
  const held = store ?? await buildCache(uri, {onProgress})
  const doc  = new PagedDoc(held, paramsOf(params))

  return {key, store: held, doc,
    source: await PagedSource.open(doc, {onReady})}
}
