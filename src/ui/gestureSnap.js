// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What a gesture STARTED from, so the commit that ends it can be undone.
//
// An editor that owns a document applies a preview to that document in place, so
// every view of it follows the drag -- the waterfall, the signal's own reading of
// it, the element on the component's face (see ui/FrameEditor.hostPreview and
// components/WaveDocEditor.hostPreview).
//
// Which means that by the time the gesture is released, the stored shape is
// ALREADY the dragged one.  So a view building its inverse by reading what it is
// editing -- `raw(this.frame)` in ui/FrameSpline.vue, `this.frames` in
// FrameEditor.setDoc -- captures the shape it has just made, and undoing that
// edit sets the shape to what it already is.  The stack steps, the redo button
// lights, and the picture does not move (Joseph, 2026-09-05).
//
// It hid for as long as it did because one op in the inverse was accidentally
// right: the Curve's derived polyline was read from a key the preview never
// wrote, so the DSP and the face undid while the panel did not -- which read as
// a stale panel rather than as a broken undo.
//
// So the host keeps what the document was before the FIRST preview of a gesture
// and rewrites the commit's inverse from it.  The inverse's shape stays the
// view's own: it says which paths its edit touched, and only the values were
// read too late.
//
// Snapshot on the first preview and not on every one -- a drag undoes to where
// it started, not to the previous mouse position -- and cleared by the commit,
// so the next gesture takes its own.  A gesture abandoned without a commit puts
// the document back from it (see restoreOps) and clears it too.


// A deep copy of what a patch is applied to, without what is not part of the
// document: the editor's own undo stack, and the caches a leaf hangs off its
// data (`_levels` alone is megabytes).  The same rule the hoist follows (see
// engine/CompoundMap.ownData).
const kept = k => k != 'history' && !k.startsWith('_')

export function gestureSnap(root) {
  if (root == null || typeof root != 'object') return root
  if (Array.isArray(root)) return root.map(gestureSnap)

  const out = {}
  for (const k in root) if (kept(k)) out[k] = gestureSnap(root[k])

  return out
}


// The ops that put `now` back to `snap`, key by key under `at`: what an
// abandoned gesture leaves behind, where the host applied its previews to the
// document itself (see editHost.hostCancel).  A key the previews added goes.
export const restoreOps = (snap, now, at) => [
  ...Object.keys(snap).map(k => ['set', [...at, k], snap[k]]),
  ...Object.keys(now ?? {}).filter(k => kept(k) && !(k in snap))
    .map(k => ['del', [...at, k]])]


const valueAt = (root, path) =>
  path.reduce((o, key) => o == undefined ? o : o[key], root)


// The inverse a view built, with its values taken from before the gesture
// instead of from a document the previews have already moved.
//
// `set` ops only.  An `ins` is undone by a `del` and a `del` by an `ins`, and
// both carry what they need already -- it is only a value read out of the live
// document that can be stale.
export const gestureInverse = (inverse, snap) =>
  snap ? inverse.map(op =>
    op[0] == 'set' ? ['set', op[1], valueAt(snap, op[1])] : op) : inverse
