// The drag payload for a library item.  The uri travels on `media`, but
// dataTransfer.getData() is unreadable during dragover -- only the type names
// are -- so the kind travels as an empty `media/<kind>` entry as well.  That is
// what lets a target accept or reject before the drop, which is what drives the
// cursor and the highlight.

const MEDIA = 'media'


export function startMediaDrag(e, item) {
  e.dataTransfer.setData(MEDIA, item.uri)
  e.dataTransfer.setData(`${MEDIA}/${item.kind}`, '')
  e.dataTransfer.effectAllowed = 'copy'
}


// The kind being dragged, or null when this isn't a media drag
export function dragKind(e) {
  for (const type of e.dataTransfer?.types ?? [])
    if (type.startsWith(MEDIA + '/')) return type.slice(MEDIA.length + 1)

  return null
}


export const mediaURI = e => e.dataTransfer.getData(MEDIA)
