import {parse, stemName} from './MediaRegistry.js'

// Pointing a component at a media file.
//
// Three callers want the same thing: a wavetable view opening a table, a
// Sampler opening a sample, and the error panel replacing one that has gone
// missing (see components/ErrorPanel.vue).  The FIELDS are why this is shared
// rather than written out where each of them needs it -- `src` alone leaves the
// component playing the old file's edits over the new file's samples, and that
// decision was already made twice, differently.

// What else goes when `src` does.  Everything here was DERIVED from the file
// being replaced, so keeping any of it is keeping a property of a file that is
// no longer loaded.
const DROPS = {
  // OPENING a file means play that file, whether or not this component was
  // holding frames or a table of its own -- a reference is the one way a table
  // is held now, and the pencil edits the FILE (see docs/Wavetable_Refs.md) --
  // the file, not an item of the set it pointed into before.
  wavetable: {table: null, frames: null, item: null},

  // Keeping the values is worse than keeping the edits: a clip saved with its
  // stretch already in it, loaded back in, would be stretched by the same
  // amount a second time.
  sample:    {edits: [], params: {}},

  // A recording is a sample as far as the component playing it is concerned
  recording: {edits: [], params: {}},
}


// The fields that open `uri` on a holder of that kind.  `name` is what the
// library called the file; without one the path supplies it, which is the case
// the error panel is in.  The uri is what the holder's document refers to:
// one from the library is carried first (see carry.js).
export function relinkFields(kind, uri, name) {
  return {src: uri, name: stemName(name || parse(uri)?.path || ''),
    ...DROPS[kind]}
}


// Fields of one bag as an undoable patch and its inverse.  A key the bag has
// never held inverts to null and not to nothing: an op restoring `undefined`
// would leave the key in place holding it.
export function bagPatch(bag, at, next) {
  const patch = [], inverse = []

  for (const [key, value] of Object.entries(next)) {
    patch.push(['set', [...at, key], value])
    inverse.push(['set', [...at, key], bag?.[key] ?? null])
  }

  return {patch, inverse}
}
