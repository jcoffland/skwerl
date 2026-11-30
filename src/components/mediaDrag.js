// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The drag payload for one or more library items.  Every uri travels on
// `media`, one per line, but dataTransfer.getData() is unreadable during
// dragover -- only the type names are -- so each distinct kind travels as an
// empty `media/<kind>` entry as well.  That is what lets a target accept or
// reject before the drop, which is what drives the cursor and the highlight.
//
// A drag of several kinds says so with one entry each; a target takes the ones
// it accepts and leaves the rest, since refusing the whole drag over one stray
// item is worse than landing what was meant.

import {hideDragImage} from './dragImage.js'
import {stemName}      from '../engine/mediaPath.js'

const MEDIA = 'media'

// ...and the uris themselves, for a target that shows what it would get before
// the drop (see ui/lanes/LaneStack.onMediaOver).  Left as they are after the drag: a
// media drag is always started here, so no other drag ever reads them.
let dragged = []


// The browser's picture of a drag is taken once, at the start, and cannot
// change -- so it is hidden and this box stands in for it: the names of what is
// carried, under the pointer, except where a target is drawing what the drop
// would make there (see `previewing`).
let box = null, covered = false, frame = 0


function carry(list) {
  uncarry()

  const names = list.map(i => stemName(i.path ?? ''))
  box = document.createElement('div')
  box.className     = 'media-carry drag-ghost'
  box.textContent   = names[0] + (1 < names.length ? ` +${names.length - 1}` : '')
  box.style.display = 'none'
  document.body.append(box)

  // Capture: a target that stops the event must not hide it from this
  document.addEventListener('dragover', carryOver, true)
  for (const t of ['drop', 'dragend']) document.addEventListener(t, uncarry, true)
}


// Before the target's own handler, which says whether it covers the box; shown
// or hidden once it has, by the next frame
function carryOver(e) {
  covered = false
  box.style.left = `${e.clientX + 12}px`
  box.style.top  = `${e.clientY + 8}px`

  frame ||= requestAnimationFrame(() => {
    frame = 0
    if (box) box.style.display = covered ? 'none' : ''
  })
}


function uncarry() {
  document.removeEventListener('dragover', carryOver, true)
  for (const t of ['drop', 'dragend']) document.removeEventListener(t, uncarry, true)
  cancelAnimationFrame(frame)
  box?.remove()
  box = null; frame = 0
}


// A target drawing its own preview of the drop, for this dragover
export const previewing = () => covered = true


export function startMediaDrag(e, items) {
  const list = [].concat(items)
  dragged    = list.map(i => i.uri)

  hideDragImage(e)
  carry(list)

  e.dataTransfer.setData(MEDIA, dragged.join('\n'))
  for (const kind of new Set(list.map(i => i.kind)))
    e.dataTransfer.setData(`${MEDIA}/${kind}`, '')

  // Both, because the same drag means two things depending on where it lands:
  // onto the grid it copies an item into a component, onto a folder in the
  // library it moves the item there (see LibraryTree).  Each target names its
  // own dropEffect, and one outside effectAllowed kills the drag outright.
  e.dataTransfer.effectAllowed = 'copyMove'
}


// Every kind being dragged; empty when this isn't a media drag
export function dragKinds(e) {
  const out = []

  for (const type of e.dataTransfer?.types ?? [])
    if (type.startsWith(MEDIA + '/')) out.push(type.slice(MEDIA.length + 1))

  return out
}


export const dragKind = e => dragKinds(e)[0] ?? null


// What a media drag in progress carries, readable during dragover
export const draggedURIs = () => dragged


export const mediaURIs = e =>
  (e.dataTransfer.getData(MEDIA) || '').split('\n').filter(Boolean)


export const mediaURI = e => mediaURIs(e)[0] ?? ''
