// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What a test against the running server needs, whichever side it tests: the
// server's own (api/test.mjs), or the app's sync against it
// (test/sync-server.mjs).  Accounts are made in the database with a session
// each, all named `test-%@skwerl.invalid`, and `cleanup` drops them with every
// byte they left -- never an account of anyone's.
import {randomUUID} from 'crypto'
import {spawnSync} from 'child_process'
import {fileURLToPath} from 'url'
import {sql, rows, sign} from './tools.mjs'

export const API = 'http://127.0.0.1:7000'
const TEST = 'test-%@skwerl.invalid'

export function account(name) {
  const email = `${name}@skwerl.invalid`
  sql(`INSERT INTO users (email, name) VALUES ('${email}', '${name}')
    ON DUPLICATE KEY UPDATE name = name`)
  const uid = +sql(`SELECT id FROM users WHERE email = '${email}'`)
  const sid = randomUUID().replace(/-/g, '')
  sql(`INSERT INTO sessions (id, uid) VALUES ('${sid}', ${uid})`)
  return {uid, sid}
}


export const call = async (who, method, path, body) => {
  const rsp = await fetch(API + path, {method,
    headers: {...who.sid && {cookie: `sid=${who.sid}`},
      'content-type': 'application/json'},
    body: body && JSON.stringify(body)})
  const text = await rsp.text()
  let json = null
  try {json = JSON.parse(text)} catch (e) {}
  return {status: rsp.status, json, text}
}


// The sweep, over the test accounts only.  What it said of itself, which is
// only ever trouble.
export const sweep = (...args) => spawnSync('node',
  [fileURLToPath(new URL('sweep.js', import.meta.url)), ...args, '--only',
    TEST], {encoding: 'utf8'}).stderr


// Whether S3 has an object
export const stored = async key =>
  (await fetch(sign('get', {key}).response.url)).status == 200


// The accounts, and every byte they left that nothing else holds -- in the
// store as well as in the database.  Their uploads first: the rows go with
// the accounts, and the objects would be left with nothing naming them.
export function cleanup() {
  for (const [key] of rows(`SELECT u.s3key FROM uploads u JOIN users s
      ON s.id = u.uid WHERE s.email LIKE '${TEST}'`))
    sign('drop', {key})
  sql(`DELETE FROM users WHERE email LIKE '${TEST}'`)

  sql(`UPDATE blobs SET unheld = NOW() - INTERVAL 2 DAY
    WHERE hash NOT IN (SELECT hash FROM holds)`)
  sweep()
}
