// The drag payload for one or more library items.  Every uri travels on
// `media`, one per line, but dataTransfer.getData() is unreadable during
// dragover -- only the type names are -- so each distinct kind travels as an
// empty `media/<kind>` entry as well.  That is what lets a target accept or
// reject before the drop, which is what drives the cursor and the highlight.
//
// A drag of several kinds says so with one entry each; a target takes the ones
// it accepts and leaves the rest, since refusing the whole drag over one stray
// item is worse than landing what was meant.

const MEDIA = 'media'


export function startMediaDrag(e, items) {
  const list = [].concat(items)

  e.dataTransfer.setData(MEDIA, list.map(i => i.uri).join('\n'))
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


export const mediaURIs = e =>
  (e.dataTransfer.getData(MEDIA) || '').split('\n').filter(Boolean)


export const mediaURI = e => mediaURIs(e)[0] ?? ''
