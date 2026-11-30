// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The database and S3 as a script outside JmpAPI reaches them: the database
// by the `mariadb` client with api/local.yaml's password, S3 by api/sign.js
// run as JmpAPI runs it, with what api/run.sh gives it (api/s3.env).  For
// api/sweep.js and api/test.mjs.
import {readFileSync} from 'fs'
import {execFileSync} from 'child_process'
import {fileURLToPath} from 'url'

const here = name => new URL(name, import.meta.url)

const pass = /db-pass: *"?([^"\n]*)"?/.exec(
  readFileSync(here('local.yaml'), 'utf8'))[1]

const env = Object.fromEntries(readFileSync(here('s3.env'), 'utf8')
  .split('\n').filter(l => l.includes('=')).map(l => l.split(/=(.*)/)))


// A statement's rows, tab-separated, no header
export const sql = q => execFileSync('mariadb', ['-h', '127.0.0.1', '-u',
  'skwerl', `-p${pass}`, 'skwerl', '-N', '-e', q], {encoding: 'utf8'}).trim()

// ...each a list of its fields
export const rows = q => sql(q).split('\n').filter(Boolean)
  .map(l => l.split('\t'))

// An action of api/sign.js
export const sign = (act, input) => JSON.parse(execFileSync('node',
  [fileURLToPath(here('sign.js')), act],
  {input: JSON.stringify(input), env: {...process.env, ...env}}))
