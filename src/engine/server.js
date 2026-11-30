// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The account's server, as sync and sharing reach it (see api/library.yaml):
// JSON in and out, the session's cookie, and what went wrong said as the
// server said it -- without the database's prefix (`DB:1644: Over quota`).

const API = '/api'

const reason = async rsp => {
  const text = await rsp.text()
  let error = text
  try {error = JSON.parse(text).error ?? text} catch (e) {}
  return String(error).replace(/^DB:\d+: /, '') || `HTTP ${rsp.status}`
}


async function call(method, path, body) {
  const rsp = await fetch(API + path, {method, credentials: 'same-origin',
    headers: body ? {'content-type': 'application/json'} : {},
    body: body && JSON.stringify(body)})

  if (!rsp.ok) {
    const e = new Error(await reason(rsp))
    e.status = rsp.status
    throw e
  }

  // ...and a write's answer, which is a word and not JSON (`HTTP_OK`)
  const text = await rsp.text()
  try {return JSON.parse(text)} catch (e) {return null}
}


export const http = {
  get:  path => call('GET', path),
  post: (path, body = {}) => call('POST', path, body),
  set:  (path, body = {}) => call('PUT', path, body),
  del:  path => call('DELETE', path),

  // Bytes from where S3 keeps them, by the URL the server signed
  async bytes(url) {
    const rsp = await fetch(url)
    if (!rsp.ok) throw new Error(`Could not read it: HTTP ${rsp.status}`)
    return rsp.blob()
  },

  // ...and one piece to there, its SHA-256 the one the URL was signed for
  async put(url, blob, piece) {
    const rsp = await fetch(url, {method: 'PUT', body: blob,
      headers: {'x-amz-content-sha256': piece}})
    if (!rsp.ok) throw new Error(`Upload refused: HTTP ${rsp.status}`)
  },
}
