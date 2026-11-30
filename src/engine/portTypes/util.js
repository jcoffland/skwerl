// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Shared by the port types and by whoever allocates for them.

// What a port holds when nothing is connected -- and so what a voice holds when
// the source has none to give it.
export const portVal = cfg => cfg.value ?? cfg.default ?? 0


// Two facts about a buffer that are not samples: whether the port is wired, and
// whether every sample of it holds the same value.  Set here so a buffer is
// never read before either has an answer.
export const flagged = buf => {
  buf.connected = false
  buf.constant  = false
  return buf
}


// The first `n` samples of a buffer, or all of it where it is shorter.  A
// missing buffer counts as bad -- a port that should hold one and does not is
// exactly what this is looking for.
//
// isFinite, not isNaN: x/0 is Infinity, which stays a number all the way to
// the first accumulator that adds it to itself.
export const badRun = (buf, n) => {
  if (!buf) return true

  const end = n < buf.length ? n : buf.length
  for (let i = 0; i < end; i++)
    if (!isFinite(buf[i])) return true

  return false
}


// Allocate `lanes` blocks per voice: the shape every sample-carrying type has,
// with the lane count the only thing that differs between them.
export const allocLanes = (voices, alloc, lanes) => {
  const buf = new Array(voices)

  for (let vo = 0; vo < voices; vo++) {
    if (lanes == 1) {buf[vo] = alloc(_BLOCK_); continue}

    buf[vo] = new Array(lanes)
    for (let l = 0; l < lanes; l++) buf[vo][l] = alloc(_BLOCK_)
  }

  return flagged(buf)
}
