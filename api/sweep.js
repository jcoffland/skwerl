#!/usr/bin/env node
// The server's housekeeping (see docs/Storage.md, The server): documents'
// versions thinned, scratch nobody has touched for 30 days dropped, and bytes
// nothing holds any more taken out of the store.  What holds what is rows
// written with what lists it and deleted with it (see library.sql, holds), so
// it is exact as it changes; what that frees is let go here, later, and not
// by the request that freed it: S3 is no part of the database's transaction,
// and an upload of the same bytes may be on its way.  So a blob nobody holds
// is let go once it has stayed so for the grace -- its row first, in a
// statement that looks again, and then its object -- and an upload, and an
// upload's own hold, once older than that.
//
//   node api/sweep.js [grace seconds, default a day] [--check]
//     [--only <email pattern>]
//
// `--check` derives the hold rows from the JSON again and adds any missing,
// which a correct server never needs.  `--only` thins and expires scratch for
// the accounts whose email is LIKE the pattern and no others -- what a test
// does, so it touches no one's library but its own.  Run from a timer (see
// api/README.md).  Running it twice does no harm.
import {sql, rows, sign} from './tools.mjs'
import {thin} from '../src/engine/versions.js'

const args  = process.argv.slice(2)
const only  = args.includes('--only') ? args[args.indexOf('--only') + 1] : null
const grace = +(args.find((a, i) => !a.startsWith('--') &&
  args[i - 1] != '--only') ?? 86400)
const past  = `NOW() - INTERVAL ${grace} SECOND`

// Whose libraries this may change
const whose = only == null ? 'TRUE' : `uid IN (SELECT id FROM users
  WHERE email LIKE '${only.replace(/'/g, "''")}')`
let blobs = 0, uploads = 0, versions = 0

// Each source's rows, from its JSON
const derive = (into, from, src, uid, join = '') => `INSERT IGNORE INTO ${into}
  SELECT s.${src}, ${uid}, t.hash FROM ${from} s ${join}
  CROSS JOIN JSON_TABLE(IFNULL(JSON_KEYS(s.json, '$.blobs'), '[]'), '$[*]'
    COLUMNS (hash VARCHAR(80) PATH '$')) t
  WHERE t.hash IN (SELECT hash FROM blobs); SELECT ROW_COUNT()`

if (args.includes('--check')) {
  const added = [
    derive('version_blobs', 'versions', 'id', 'l.uid',
      'JOIN library l ON l.id = s.entry'),
    derive('scratch_blobs', 'scratch', 'id', 's.uid'),
    derive('share_blobs', 'shares', 'code', 's.uid'),
  ].reduce((n, q) => n + +sql(q), 0)

  if (added) console.error(`check: ${added} holds were missing`)
}

// Versions thinned (see src/engine/versions.js), a document at a time
const keep = +sql(`SELECT ConfigGetFunc('keep', 10)`)
const many = new Map
for (const [entry, id, saved] of rows(`SELECT entry, id, saved FROM versions
    WHERE entry IN (SELECT entry FROM versions GROUP BY entry
      HAVING ${keep} < COUNT(*))
    AND entry IN (SELECT id FROM library WHERE ${whose})`))
  many.set(entry, [...many.get(entry) ?? [], {id, saved: +saved}])

for (const [entry, vs] of many)
  try {
    const kept = new Set(thin(vs.map(v => v.saved), keep))
    const drop = vs.filter(v => !kept.has(v.saved)).map(v => v.id)
    if (!drop.length) continue
    sql(`CALL VersionsDrop('${entry}', '${JSON.stringify(drop)}')`)
    versions += drop.length

  } catch (e) {console.error(`versions of ${entry}: ${e.message}`)}

sql(`DELETE FROM scratch WHERE touched <= NOW() - INTERVAL 30 DAY
  AND ${whose}`)
sql(`DELETE FROM uploaded WHERE created <= ${past}`)

// The clock: stopped for what is held again, started for what is not held
sql(`UPDATE blobs SET unheld = NULL WHERE unheld IS NOT NULL
  AND hash IN (SELECT hash FROM holds)`)
sql(`UPDATE blobs SET unheld = NOW() WHERE unheld IS NULL
  AND hash NOT IN (SELECT hash FROM holds)`)

for (const [hash, key] of rows(`SELECT hash, s3key FROM blobs
    WHERE unheld <= ${past}`))
  try {
    // ...an upload of these bytes finishing meanwhile holds them first (see
    // UploadDone), and then this deletes nothing
    const gone = sql(`DELETE FROM blobs WHERE hash = '${hash}'
      AND NOT EXISTS (SELECT 1 FROM holds WHERE hash = '${hash}');
      SELECT ROW_COUNT()`)
    if (gone == '1') {sign('drop', {key}); blobs++}

  } catch (e) {console.error(`blob ${hash}: ${e.message}`)}

for (const [id, key] of rows(`SELECT id, s3key FROM uploads
    WHERE created <= ${past}`))
  try {
    sign('drop', {key})
    sql(`DELETE FROM uploads WHERE id = '${id}'`)
    uploads++

  } catch (e) {console.error(`upload ${id}: ${e.message}`)}

console.log(`sweep: ${versions} versions, ${blobs} blobs, ${uploads} uploads`)
