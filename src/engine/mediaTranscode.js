// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import registry from './MediaRegistry.js'
import openSource from './audioSource.js'
import {encodeStream} from './encode.js'

// Audio out of the library in another format: a WAV exported as an AAC, an
// imported MP3 kept as a WAV, a take made small enough to send.
//
// This is where encoding lives now.  It used to be the wave editor's, behind a
// file picker of its own, so it was reachable from exactly one place and only
// for the clip that happened to be open (see docs/Media_Library.md).
//
// Length is not a limit, and that is the whole design: the container is walked
// into packets, the packets are decoded a few at a time, and what comes out
// goes straight into the encoder and is gone.  A twelve hour clip transcodes in
// the memory a five second one does -- nothing here ever holds the audio (see
// audioSource.js, encode.encodeStream).


const blobOf = async uri => {
  const raw = await registry.raw(uri)
  return raw instanceof Blob ? raw : new Blob([raw])
}


// {chans, from, len}, the shape encodeStream takes.  `blocks()` with no token
// starts at the beginning, which is the whole of what a transcode wants -- no
// page cache and no index, unlike a region read out of the middle.
async function *sourceBlocks(src) {
  for await (const block of src.blocks())
    yield {chans: block.chans, from: 0, len: block.len}
}


// Decode `uri` and write it into `sink` as `fmt`.  opts: {onProgress, stopped}
export async function transcode(uri, fmt, sink, opts = {}) {
  const src = await openSource(await blobOf(uri))

  return encodeStream(fmt, sourceBlocks(src), src.rate, src.channels, sink,
    {frames: src.length, ...opts})
}


// What a transcode would be working on, for a dialog that wants to say so
// before it starts.  Reads the container's head, not its audio.
export async function audioFacts(uri) {
  const src = await openSource(await blobOf(uri))

  return {rate: src.rate, channels: src.channels, frames: src.length,
    sec: src.length / src.rate, kind: src.kind}
}
