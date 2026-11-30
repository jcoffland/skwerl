// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {reactive} from 'vue'
import {isSampleDoc} from '../engine/MediaRegistry.js'
import {clipSeconds} from '../engine/SampleCache.js'
import {secText}     from '../engine/mediaTree.js'

// A clip's length for a row's tooltip, in the library tree and the browser's
// list.  What the library recorded where it did -- a recording, a saved wav --
// and otherwise read off the container on first hover, once per version of the
// file: a header and not a decode (see SampleCache.clipSeconds).
const read = reactive({})
const keyOf = item => `${item.uri}@${item.mtime}-${item.size}`
const isClip = item => (item?.kind == 'sample' || item?.kind == 'recording') &&
  !isSampleDoc(item.path)


export function lengthTitle(item) {
  if (!isClip(item)) return null
  const sec = item.meta?.sec || read[keyOf(item)]

  return sec ? secText(sec) : null
}


export async function hoverLength(item) {
  const key = isClip(item) && !item.meta?.sec && keyOf(item)
  if (!key || key in read) return

  read[key] = 0
  read[key] = await clipSeconds(item.uri)
}
