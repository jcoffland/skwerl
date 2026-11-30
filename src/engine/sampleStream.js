// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {SILENCE} from '../algo/PieceList.js'

// The samples a paged clip really is, in order, at full resolution.
//
// A cache written since 2026-09-22 is float32 and IS the audio, decoded once
// in order (see SampleCache.writeCache) -- so an export reads its pieces
// straight off the pages, with nothing decoded again.  That is `src` null.
//
// An older int16 cache is only a picture of the audio, and what is SAVED
// cannot come off it, because that is what a Sampler will play (see
// samplePage.js).  So there the export decodes each stretch again from the
// original file, using the index the import wrote to start reading at the
// right place rather than at the beginning (see SampleCache).  Decoding half an
// hour again was most of what a save from a long clip cost (Joseph,
// 2026-10-12).
//
// It hands out blocks and never an array of the whole thing: twelve hours of
// float32 is sixteen gigabytes, and the point of all of this is that no part
// of it is ever held.

// Samples per block of silence, and how much of a reversed stretch is decoded
// at a time.  A decoder cannot run backwards, so a reversed piece is decoded
// forwards in chunks and each chunk turned round -- which costs one seek per
// chunk, and four seconds is where that stops mattering.
const HUSH = 1 << 15
const REV  = 4 * 48000


// Blocks covering [from, from + len) of the ORIGINAL clip.  Views into what the
// decoder handed over, not copies: the caller has them until it asks for the
// next one.  Off the pages where there is no source to decode.
export async function *streamBase(src, store, from, len) {
  if (len <= 0) return
  if (!src) return yield *streamStore(store, from, from + len)

  // The last index entry at or before what is wanted.  What lies between it
  // and the audio is thrown away, and is also the pre-roll (see SampleCache).
  let entry = {at: 0, token: undefined}

  for (const e of store.meta.index ?? []) if (e.at <= from) entry = e

  let at = entry.at

  for await (const block of src.blocks(entry.token)) {
    const a = Math.max(from, at)
    const b = Math.min(from + len, at + block.len)

    if (a < b) yield {chans: block.chans, from: a - at, len: b - a}

    at += block.len
    if (from + len <= at) return
  }
}


// ...gathered into arrays of their own, for a caller that wants a stretch at
// once rather than as it arrives
export async function readBase(src, store, from, len) {
  const out = Array.from({length: store.channels},
    () => new Float32Array(Math.max(0, len)))
  let done = 0

  for await (const b of streamBase(src, store, from, len)) {
    for (let c = 0; c < out.length; c++)
      out[c].set((b.chans[c] ?? b.chans[0]).subarray(b.from, b.from + b.len),
        done)

    done += b.len
  }

  return out
}


// One piece's worth, with what that piece carries put on.  A block handed out
// here is the caller's to read and nothing else's.
async function *streamSpan(src, store, span, chans) {
  const g = span.invert ? -span.gain : span.gain

  if (span.src == SILENCE) {
    const hush = Array.from({length: chans}, () => new Float32Array(HUSH))

    for (let at = 0; at < span.len; at += HUSH)
      yield {chans: hush, from: 0, len: Math.min(HUSH, span.len - at)}

    return
  }

  // Backwards: decoded forwards a chunk at a time, from the far end, and each
  // chunk turned round.  The index is what makes the seeks affordable.
  if (span.reverse) {
    for (let end = span.at + span.len; span.at < end;) {
      const start = Math.max(span.at, end - REV)
      const got   = await readBase(src, store, start, end - start)

      for (const ch of got) ch.reverse()
      if (g != 1) for (const ch of got)
        for (let i = 0; i < ch.length; i++) ch[i] *= g

      yield {chans: got, from: 0, len: end - start}
      end = start
    }

    return
  }

  for await (const b of streamBase(src, store, span.at, span.len)) {
    // Scaled into arrays of its own only where there is something to scale:
    // a piece at unity is handed straight through
    if (g == 1) {yield b; continue}

    const out = b.chans.map(ch => {
      const part = ch.slice(b.from, b.from + b.len)

      for (let i = 0; i < part.length; i++) part[i] *= g

      return part
    })

    yield {chans: out, from: 0, len: b.len}
  }
}


// The whole of [from, to) of the clip as it now reads
export async function *streamPieces(src, store, list, from, to) {
  const chans = store.channels

  for (const span of list.spans(Math.max(0, from), Math.min(list.length, to)))
    yield *streamSpan(src, store, span, chans)
}


// ...and the same for a clip that is already in memory, so an export has one
// shape whichever kind of document it came from
export async function *streamChans(chans, from, to, size = 1 << 15) {
  for (let at = from; at < to; at += size)
    yield {chans, from: at, len: Math.min(size, to - at)}
}


// ...and for a clip whose PAGES are the master, which is a recording: there is
// no source to decode again, and none is needed -- a take's pages are float32
// and are the audio itself (see samplePage.js, SampleServer).
export async function *streamStore(store, from = 0, to = store.length) {
  for (let at = Math.max(0, from); at < Math.min(to, store.length);) {
    const i    = store.pageOf(at)
    const got  = await store.page(i)
    const off  = at - store.pageAt(i)
    const len  = Math.min(to - at, (got?.[0]?.length ?? 0) - off)

    if (!got || len <= 0) return

    yield {chans: got, from: off, len}
    at += len
  }
}
