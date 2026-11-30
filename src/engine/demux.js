// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import BlobReader from './blobReader.js'
import demuxMP3   from './demuxMP3.js'
import demuxMP4   from './demuxMP4.js'
import demuxWebM  from './demuxWebM.js'
import demuxOgg   from './demuxOgg.js'

// Which container a blob is, and a demuxer for it.
//
// All four answer the same way, and it is the smallest interface that lets a
// twelve hour file be read twice -- once through, to build the cache, and then
// in pieces, to decode a region at full resolution for an export:
//
//   {config, rate, channels, length, async *packets(from)}
//
// A packet carries `offset`, which is whatever THAT container needs to start
// reading again there: a byte offset in an mp3, a sample number in an mp4, the
// start of a cluster or a page in the other two.  Nothing outside looks at it
// -- the import writes one down every few seconds and hands it back later (see
// SampleCache) -- so a container can be addressed however suits it.
//
// Timestamps run from zero at whatever `packets` was resumed from, not from
// the start of the file.  A decoder wants them going up evenly; where in the
// clip that is, the caller already knows.

const KINDS = [
  {name: 'mp4',  demux: demuxMP4,
    is: b => tag(b, 4) == 'ftyp' || tag(b, 4) == 'moov'},
  {name: 'ogg',  demux: demuxOgg,  is: b => tag(b, 0) == 'OggS'},
  {name: 'webm', demux: demuxWebM,
    is: b => b[0] == 0x1a && b[1] == 0x45 && b[2] == 0xdf && b[3] == 0xa3},
  // Last: an mp3 is recognised by finding a frame, and an ID3 tag on the front
  // of one is common enough that the tag alone is not the test
  {name: 'mp3',  demux: demuxMP3,
    is: b => (b[0] == 0xff && (b[1] & 0xe0) == 0xe0) ||
      (b[0] == 0x49 && b[1] == 0x44 && b[2] == 0x33)},
]

const tag = (b, at) =>
  String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3])


export async function kindOf(blob) {
  const b = new Uint8Array(await blob.slice(0, 16).arrayBuffer())

  return KINDS.find(k => k.is(b))?.name ?? ''
}


// A demuxer, and the reader it is walking -- which the caller keeps, so that
// resuming does not re-open the blob
export async function demux(blob) {
  const b    = new Uint8Array(await blob.slice(0, 16).arrayBuffer())
  const kind = KINDS.find(k => k.is(b))

  if (!kind) throw new Error('Unrecognised audio container')

  const reader = new BlobReader(blob)

  return {kind: kind.name, reader, ...await kind.demux(reader)}
}
