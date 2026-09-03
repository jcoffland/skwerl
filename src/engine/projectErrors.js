import {reactive} from 'vue'
import {parse, baseName} from './MediaRegistry.js'

// What is wrong with the project as loaded, for the panel that offers to fix it
// (see components/ErrorPanel.vue).
//
// DERIVED state and not a log.  An entry is keyed by the media URI that failed
// and carries the holders still asking for it, so it goes away by itself when
// the file resolves or the component is deleted -- which is what makes it safe
// to leave the tab up for as long as the condition lasts, and what stops a
// stale entry outliving the project it was about.
//
// Media is the only producer so far.  The engine's warnings and the NaN halt
// (see App.onWarn/onHalt) flash in the status bar for three seconds and are
// then lost, including the one that names the component that went bad; they
// belong here too, and nothing in this file is about media.
//
// TWO stores, and the split matters.  What the panel DRAWS is reactive; the
// bag a fix has to patch is not, because it is the live config object of a
// component in the graph and putting one in a `reactive()` hands back a proxy
// of it.  The panel would then build its patch against an object that is not
// the one the graph holds, and `markRaw` on it is worse -- that flag is
// permanent and would follow the config into everything else that reads it.

// uri -> {uri, kind, source, path, name, keys: []}
const media = reactive({})

// holder key -> {cid, port, data}.  Plain, and written in step with `keys`
// above, so a render driven by one always sees the other.
const bags = new Map()

export default media

export const errorCount = () => Object.keys(media).length

// Insertion order, which is the order they were found in the graph
export const mediaErrors = () => Object.values(media)

// The components asking for one, as the ids and bags an edit needs
export const mediaHolders = err =>
  (err?.keys ?? []).map(key => bags.get(key)).filter(Boolean)


// One holder could not be given the file it asks for.  `key` is what
// MediaResolve tracks it by (a component id, or one of its face elements);
// `data` is the bag a fix has to patch, which is the same object the view
// behind that element edits.
export function mediaFailed(uri, {key, cid, port, data}) {
  const at = parse(uri)
  if (!at) return

  const hit = media[uri] ??= {uri, kind: at.kind, source: at.source,
    path: at.path, name: baseName(at.path), keys: []}

  bags.set(key, {cid, port, data})
  if (!hit.keys.includes(key)) hit.keys.push(key)
}


// This holder is being resolved again, so whatever it was blamed for is stale.
// Called whether or not the new attempt succeeds: the holder may now be asking
// for a different file, and it must not stay attached to the old one's entry.
export function clearHolder(key) {
  bags.delete(key)

  for (const [uri, hit] of Object.entries(media)) {
    const at = hit.keys.indexOf(key)
    if (at < 0) continue

    hit.keys.splice(at, 1)
    if (!hit.keys.length) delete media[uri]
  }
}


export function clearAll() {
  for (const uri of Object.keys(media)) delete media[uri]
  bags.clear()
}
