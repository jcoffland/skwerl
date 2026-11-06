import fs   from 'fs'
import path from 'path'
import {resolve, shipped} from './media.js'
import {PREVIEW, preview} from './MediaServer.js'
import {shippedIds} from './assetIds.js'
import {blobIndex}  from './blobIndex.js'

// A build has no backend, so the three routes MediaServer.js answers are
// emitted as static files under dist/media.  The client (MediaLibrary.js)
// cannot tell the two apart.
//
// Only what media/shipped.json names is copied: a developer's tree carries
// gigabytes of third-party tables that have no business in a build.

const KB = n => `${Math.round(n / 1024)}KB`


function write(file, bytes) {
  fs.mkdirSync(path.dirname(file), {recursive: true})
  fs.writeFileSync(file, bytes)
}


function emit(out) {
  const dir = path.join(out, 'media')

  // The ids of what ships, as the dev server's `ids` route answers them
  write(path.join(dir, 'ids'), JSON.stringify(shippedIds()))

  // ...and its audio by hash, as the `blobs` route answers it
  const ship = shipped()
  write(path.join(dir, 'blobs'), JSON.stringify(blobIndex(new Set(Object
    .entries(ship).flatMap(([kind, files]) => files.map(f =>
      `${kind}/${f.path}`))))))

  for (const [kind, files] of Object.entries(ship)) {
    write(path.join(dir, 'list', kind), JSON.stringify({kind, files}))
    if (!files.length) continue

    let bytes = 0

    for (const file of files) {
      const full = resolve(kind, file.path)
      write(path.join(dir, 'file', kind, file.path), fs.readFileSync(full))
      bytes += file.size

      // Null where the kind holds a format with no server-side reduction: a
      // frame document is rendered from its descriptions in the browser
      const thumb = PREVIEW[kind] && preview(kind, full)
      if (thumb)
        write(path.join(dir, 'preview', kind, file.path), thumb.bytes)
    }

    console.log(`media: ${kind} ${files.length} files, ${KB(bytes)}`)
  }
}


export default function mediaBuild() {
  let out

  return {
    name:  'skwerl-media-build',
    apply: 'build',

    configResolved(config) {out = path.resolve(config.root, config.build.outDir)},
    writeBundle() {emit(out)},
  }
}
