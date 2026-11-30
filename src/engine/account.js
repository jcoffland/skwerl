// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Who is signed in, if anyone (see api/auth.yaml, docs/Storage.md).  The server
// is optional: without one, or with no provider configured, there is no
// account and the library is this browser's alone -- which is everything there
// was before there was a server.

const API = '/api'

// Which provider a sign-in went to, and the address it left from, across the
// trip there and back
const KEY = 'skwerl-sign-in'

// Whose library this browser opens: the account last known signed in,
// remembered so the library opens before the server answers -- or without
// one, offline (see docs/Storage.md, One library)
const WHO = 'skwerl-account'

// Where the provider sends the browser back to: the app's root, which is what
// is registered with the provider -- not the link it may have left from
const here = () => location.origin + import.meta.env.BASE_URL

const json = async (url, fallback) => {
  try {
    const rsp = await fetch(url, {credentials: 'same-origin'})
    return rsp.ok ? await rsp.json() : fallback
  } catch (e) {return fallback}
}


// Back from the provider, the code it gave finishes the sign-in, and the
// address is put back as it was
//
// The address goes back at once, before anything is asked of the server: what
// the page opens is decided by it (see App.mounted).
async function finish() {
  const q = new URLSearchParams(location.search)
  let trip = null
  try {
    trip = JSON.parse(sessionStorage.getItem(KEY))
    sessionStorage.removeItem(KEY)
  } catch (e) {}

  if (!trip?.provider || !q.get('code') || !q.get('state')) return

  const done = new URLSearchParams(
    {state: q.get('state'), code: q.get('code'), redirect_uri: here()})
  history.replaceState(null, '', (trip.from ?? here()) + location.hash)

  await json(`${API}/login/${encodeURIComponent(trip.provider)}?${done}`,
    null)
}


// {user, providers, known}: the session's user, or null, the providers that
// can be signed in with, and whether the server said so -- signed out is its
// 401, and no answer is not knowing
export async function account() {
  await finish()

  let user = null, known = false
  try {
    const rsp = await fetch(`${API}/login/`, {credentials: 'same-origin'})
    known = rsp.ok || rsp.status == 401
    if (rsp.ok) user = await rsp.json()
  } catch (e) {}

  const providers = await json(`${API}/login/providers`, [])
  return {user: user?.uid ? user : null, providers: providers ?? [], known}
}


export function lastAccount() {
  try {return localStorage.getItem(WHO)} catch (e) {return null}
}


export function remember(uid) {
  try {
    if (uid == null) localStorage.removeItem(WHO)
    else localStorage.setItem(WHO, uid)
  } catch (e) {}
}


// The browser's database for an account's library, or for none
export const libraryName = uid => `skwerl-library-${uid ?? 'local'}`


// Away to the provider, which sends the browser back here with a code (see
// finish).  JmpAPI answers with where to go rather than sending us there.
export async function signIn(provider) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(
      {provider, from: location.origin + location.pathname}))
  } catch (e) {}

  const go = await json(`${API}/login/${encodeURIComponent(provider)}?` +
    new URLSearchParams({redirect_uri: here()}), null)

  if (!go?.redirect) throw new Error(`Cannot sign in with ${provider}`)
  location.href = go.redirect
}


export async function signOut() {
  await fetch(`${API}/logout`, {method: 'PUT', credentials: 'same-origin'})
}
