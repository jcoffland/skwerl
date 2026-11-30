// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import PieceList, {SILENCE, piece} from './PieceList.js'

// What the editor's buttons do to a clip that is described rather than held.
//
// The counterpart of sampleEdit.js, and shorter for one reason: nothing here
// produces samples.  Where that one hands a splice the audio it wants -- a
// reversed copy, a faded copy -- this hands it PIECES, and what they mean is
// worked out when something finally reads them (see sampleStream, PagedSource).
//
// So the ops that survive are the ones expressible as extents:
//
//   delete, trim, silence, reverse, invert, gain, normalize, copy, paste
//
// The ones that are not are the ones that resynthesise -- a fade, a stretch, a
// pitch shift, a resample.  Those are not missing: a fade, a gain, a stretch
// and a shift are values the whole clip is SET to rather than edits made to a
// region (see sampleParams.js), and that is where they live for a paged clip.
// What is gone is applying one to a region in the middle, which for a twelve
// hour recording is not what the tools are for.

const clampRange = (doc, at, len) => {
  const start = Math.max(0, Math.min(Math.round(at), doc.length))

  return [start, Math.max(0, Math.min(Math.round(len), doc.length - start))]
}


export const spliceOp = (at, del, pieces = []) => ({op: 'splice', at, del,
  pieces})


export const deleteOp = (at, len) => spliceOp(at, len, [])


// A stretch of nothing, which is one piece however long it runs
export function silenceOp(list, at, len) {
  [at, len] = clampRange(list, at, len)

  return len ? spliceOp(at, len, [piece(SILENCE, 0, len)]) : null
}


// The pieces of a range put back in the other order, each one flipped: read
// backwards, a run of the source IS that run reversed
export function reverseOp(list, at, len) {
  [at, len] = clampRange(list, at, len)
  if (!len) return null

  return spliceOp(at, len, list.slice(at, len).reverse()
    .map(p => ({...p, reverse: !p.reverse})))
}


// Its own inverse, and still not a sample rewritten
export function invertOp(list, at, len) {
  [at, len] = clampRange(list, at, len)
  if (!len) return null

  return spliceOp(at, len,
    list.slice(at, len).map(p => ({...p, invert: !p.invert})))
}


// Multiplied onto what each piece already carries, so two gains are one
// number and not two passes
export function gainOp(list, at, len, db) {
  [at, len] = clampRange(list, at, len)
  if (!len) return null

  const g = Math.pow(10, db / 20)

  return spliceOp(at, len,
    list.slice(at, len).map(p => ({...p, gain: p.gain * g})))
}


// Keep [at, at + len) and drop what is either side.  The tail goes first, so
// the head's indexes are still the ones measured here.
export function trimOps(list, at, len) {
  [at, len] = clampRange(list, at, len)
  const ops = []

  if (at + len < list.length)
    ops.push(deleteOp(at + len, list.length - at - len))
  if (at) ops.push(deleteOp(0, at))

  return ops
}


// A copy is the pieces, not the audio: pasting them back is exact and free,
// and what they refer to is only read when something has to make a sound
export const copyPieces = (list, at, len) => list.slice(...clampRange(list, at,
  len))

export const pasteOp = (at, pieces) => spliceOp(at, 0, pieces)


// Lift [at, at + len) out and put it back down at `to`, which is a position in
// the clip as it stands now
export function moveOps(list, at, len, to) {
  [at, len] = clampRange(list, at, len)
  const got  = list.slice(at, len)
  const dest = Math.max(0, Math.min(Math.round(to), list.length))

  return [deleteOp(at, len),
    pasteOp(at < dest ? Math.max(at, dest - len) : dest, got)]
}


// --- Measuring ---------------------------------------------------------------
// What a range reaches, from the envelope rather than from the samples: for a
// twelve hour clip the samples are on disk and the envelope is in memory, and
// the peak of a bucket IS the peak of what it covered (see peaks.js).
//
// `level` is a function taking a source and a base range and returning the
// {min, max} over it -- the caller's, because only it knows what a source is.
export function peakOf(list, at, len, level) {
  [at, len] = clampRange(list, at, len)
  let peak = 0

  for (const s of list.spans(at, at + len)) {
    const {min, max} = level(s) ?? {min: 0, max: 0}
    const g = s.gain

    peak = Math.max(peak, Math.abs(min) * g, Math.abs(max) * g)
  }

  return peak
}


export const dbOf = level => level <= 1e-7 ? -Infinity : 20 * Math.log10(level)


export function normalizeOp(list, at, len, level, targetDb = -0.3) {
  const peak = peakOf(list, at, len, level)
  if (!peak) return null

  return gainOp(list, at, len, targetDb - dbOf(peak))
}


// Every op the editor can ask for, by the same descriptions sampleEdit takes --
// so the toolbar says `{op: 'reverse'}` and does not know which kind of
// document it is talking to
export function compile(list, e, ctx = {}) {
  switch (e.op) {
  case 'delete':    return deleteOp(e.at, e.len)
  case 'silence':   return silenceOp(list, e.at, e.len)
  case 'reverse':   return reverseOp(list, e.at, e.len)
  case 'invert':    return invertOp(list, e.at, e.len)
  case 'gain':      return gainOp(list, e.at, e.len, e.db)
  case 'normalize': return normalizeOp(list, e.at, e.len, ctx.level, e.db)
  case 'trim':      return trimOps(list, e.at, e.len)
  case 'paste':     return pasteOp(e.at, e.pieces)
  }

  throw new Error(`${e.op} needs the samples, which a paged clip does not hold`)
}
