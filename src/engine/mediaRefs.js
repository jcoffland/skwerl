import {idRef}   from './MediaRegistry.js'
import {holders} from './blobTable.js'

// A config's references by path to the user's own, as ids (see
// MediaRegistry.idRef), on the `src`s `holders` lists (see blobTable.js).  Its
// own fields only: upgradeGraph walks a compound.  What a file from before ids
// held; goes with the migration of references (see migrateRefs.js).
export function fixRefs(config) {
  for (const h of holders(config))
    if (typeof h?.src == 'string') h.src = idRef(h.src)
}
