// Who is signed in, if anyone (see api/auth.yaml, docs/Storage.md).  The server
// is optional: without one, or with no provider configured, there is no
// account and the library is this browser's alone -- which is everything there
// was before there was a server.

const API = '/api'

// Which provider a sign-in went to, and the address it left from, across the
// trip there and back
const KEY = 'skwerl-sign-in'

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


// {user, providers}: the session's user, or null, and the providers that can
// be signed in with
export async function account() {
  await finish()

  const [user, providers] = await Promise.all([
    json(`${API}/login/`, null), json(`${API}/login/providers`, [])])

  return {user: user?.uid ? user : null, providers: providers ?? []}
}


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
