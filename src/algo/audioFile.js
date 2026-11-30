// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import WaveFile from './WaveFile.js'
import FlacFile from './FlacFile.js'

// The containers read here rather than by the browser: a wav and a flac.
//
// Worth doing for both.  `decodeAudioData` resamples to the context's rate, so
// a file's own rate -- what the library shows, and what a component asks to be
// resampled from (see engine/mediaAudio.samples) -- would be gone; and it wants
// the whole file in memory twice over.
//
// Decided by the MAGIC and not the extension.  A file named .wav that is really
// an mp3 is common enough to matter, and answering null for it sends it to the
// audio stack, which is exactly where it belongs.  openSource decides the same
// way for the streaming side (see engine/audioSource.js).

const tag = (b, at) =>
  String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3])


// {rate, bits, channels: [Float32Array]}, or null where this is not ours
export default function readAudio(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)

  if (tag(b, 0) == 'RIFF' && tag(b, 8) == 'WAVE') return WaveFile.parse(b)
  if (tag(b, 0) == 'fLaC') return FlacFile.parse(b)

  return null
}
