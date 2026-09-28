import registry, {isReferenced, stemName, joinPath, dirOf}
  from '../engine/MediaRegistry.js'


// What may be moved or renamed: the user's own, of a kind nothing holds the
// address of -- which is projects and nothing else (see mediaKinds.js).  Every
// other kind is referenced BY a project, so reorganising one breaks it.
export const canMove = item =>
  item?.source == 'user' && !isReferenced(item.kind)


// The name only, in the folder it is already in.  The EXTENSION is kept: it is
// what the file's format is, which a rename is not the place to change --
// saving under another Type is (see engine/mediaFormats.js).
//
// The new path, or null where nothing was renamed: no name given, the same one,
// or an overwrite declined (see MediaRegistry.move).  The library tree and the
// media browser both rename through here.
export async function renameMedia(item, prompt) {
  const ext  = item.path.slice(stemName(item.path).length)
  const name = await prompt(
    {title: 'Rename', label: 'Name', value: stemName(item.path)})
  if (!name) return null

  const dest = joinPath(dirOf(item.path), name.replace(/\//g, '-') + ext)
  if (dest == item.path) return null

  return await registry.move(item.uri, dest) ? dest : null
}
