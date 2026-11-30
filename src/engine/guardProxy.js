// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Nothing in the graph may hold a Vue proxy.
//
// A component config is structured-cloned (a drag copy), JSON'd (a save, the
// clipboard, App.deepRaw) and posted to the audio thread.  `structuredClone`
// refuses a Proxy outright -- `#<Object> could not be cloned` -- so one that has
// got into the graph is a component that cannot be copied, saved by some paths,
// or sent anywhere, and nothing says which one or why.
//
// It gets in the same way every time: code that READS through a reactive object
// and writes what it read back into the graph.  Vue's `set` trap unwraps the
// value it is HANDED, one level -- so `a.b = proxy` stores the raw object and
// looks fine, while `a.b = {x: proxy}` stores the proxy and does not.  A write
// is therefore safe or not depending on where the braces are, which is not a
// rule anyone can hold while editing.  It has bitten twice: a Piano Roll that
// could not be copied (2026-09-13, fixed by ui/docEditor.plain) and a compound's
// face element (2026-09-17, see CompoundMap.hoistFace).
//
// So: in DEV, walk a config and say the PATH of the first proxy found -- after
// anything that publishes into one (hoistConfig), and before the clone where it
// would otherwise surface as an unattributed throw (DragGridAction).  Silent in
// production and never imported by the audio thread's hot path.
//
// Those two and no more.  A walk of the whole graph after every command would
// catch one from any source, and it was there for a day: it costs a full tree
// walk on every autosave to guard against a mistake nothing had made in the
// places it could reach, which is not a trade worth carrying (Joseph,
// 2026-09-17).  Add it back at App.writeProject if this ever goes quiet again.
//
// `test/guard.js` runs the real hoist over a real reactive config, which is the
// oracle the first two attempts at this did not have: both leaks are invisible
// in the source, and a stand-in for a proxy cannot show that.
//
// Detected by `__v_raw` -- Vue's own marker, which a reactive proxy answers and
// a plain object does not -- rather than by importing `vue`, because this file
// is reached from the worker (see engine/faces.js, which the audio thread
// loads).
//
// Delete this function and its call to be rid of it.

// ...and the cure, for the one place that cannot avoid the shape: a value read
// through reactive state and put inside a fresh object (see
// CompoundMap.hoistFace, which publishes a face element from three reads off
// one leaf).  `__v_raw` IS the object the proxy stands for, so this preserves
// identity -- which matters, because what the hoist publishes has to BE the
// leaf's object and not a copy of it.
//
// Shallow, like Vue's own unwrap.  Anything deeper is a fresh object built here,
// and the guard above says where when it is not.
export const rawOf = o => o?.__v_raw ?? o


const warned = new Set()

// Where the first one is, as a path, or null.  Separate from the guard so it can
// be tested outside a browser, where `import.meta.env` does not exist.
//
// EVERYTHING is walked -- caches, the undo stack, the lot.  This answers one
// question: would `structuredClone` refuse this?  So what it looks at has to be
// what the clone looks at, and the clone looks at every own enumerable key.
// Skipping `_` caches and `history` was a guess at what is "not really the
// graph", and it cost the whole point of having a guard: the undo stack held the
// proxy, this said nothing, and the drag copy went on failing with no path
// (Joseph, 2026-09-17).  `_owner` is non-enumerable, so the clone does not see
// it and neither does this.
//
// A proxy is a finding when it is STORED IN the graph, never when it is the
// handle you are holding: `this.graph` is reactive by definition, and so is any
// config reached through it, so the walk unwraps as it descends and reports only
// what a raw object has a proxy sitting inside it.  Reporting the root instead
// made the net cry wolf on every autosave, which is worse than no net at all
// (Joseph, 2026-09-17).
//
// Typed arrays and buffers short-circuit, because a clone takes them whole and
// there is nothing inside one to find.
export function proxyAt(o, path = '', seen = new Set()) {
  o = rawOf(o)

  if (!o || typeof o != 'object' || seen.has(o)) return null
  if (ArrayBuffer.isView(o) || o instanceof ArrayBuffer) return null

  seen.add(o)

  for (const [key, v] of Object.entries(o)) {
    const at = v?.__v_raw ? (path ? `${path}.${key}` : key)
      : proxyAt(v, path ? `${path}.${key}` : key, seen)
    if (at) return at
  }

  return null
}


export function guardProxy(config, where = '') {
  if (!import.meta.env?.DEV || !config) return config

  const at = proxyAt(config, where)
  if (!at || warned.has(at)) return config

  warned.add(at)
  console.warn(`graph: a Vue proxy at ${at} -- whatever wrote it read through ` +
    `reactive state and nested what it read (see engine/guardProxy.js)`)

  return config
}
