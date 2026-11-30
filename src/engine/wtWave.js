// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import WaveFile  from '../algo/WaveFile.js'
import {docOf, rawOf, renderFrame, posOf, frameCount, MAX_FRAMES, RAW_SIZE}
  from './frameDoc.js'

// A `.wav` wavetable in and out of a frame document.  Read from the library by
// engine/wavetableFile.js, the one reader of either format.
//
// Serum's format, and the reason it is import/export and never the store: a .wav
// can hold nothing but samples, so a document saved into one loses every
// description -- the `3` in `tanh(3*x)` could never be edited again.  A document
// that came FROM one holds `raw` frames, which is the kind that exists so that a
// captured shape is not forced through a 32-term projection (see frameDoc.js).
//
// Frames span the document's axis either way.  A wavetable's samples are uniform
// in phase and a transfer curve's are uniform in x, and the two differ by
// 1/sqrt(1 - x^2) -- but neither reading is written down in the file, so the
// conversion is a copy and the interpretation stays with the consumer (see
// docs/Wavetable_Editor.md).

// How the frame size travels: Serum writes it into a `clm ` chunk and reads it
// back from there, so a table exported without one is guessed at by whichever
// power of two divides its length (see WaveTable.frameSize).
const clm = size =>
  new TextEncoder().encode(`<!>${size} 00000000 wavetable (Skwerl)`)


// Concatenated single-cycle frames as a document: one `raw` frame each.
//
// Which is what taking up ANY table as the patch's own comes to -- a parsed .wav,
// an embedded copy, or the built-in default -- so it is one function and not
// three (see ui/Wavetable3D.editFrames).
export function docFromSamples(data, size) {
  const n = Math.max(1, Math.min(MAX_FRAMES, Math.floor(data.length / size)))

  return {frames: Array.from({length: n}, (_, i) =>
    rawOf(data.subarray(i * size, (i + 1) * size)))}
}


// The document rendered to SAMPLES: every frame at the same length, one buffer,
// which is the form both a .wav and a WaveTable want.
//
// A length has to be chosen here because a document of descriptions has none of
// its own -- a frame is a shape, not a number of samples.
export function docSamples(d, size = RAW_SIZE) {
  const doc = docOf(d)
  const n   = frameCount(doc)
  const out = new Float32Array(n * size)
  const lut = new Float32Array(size)

  for (let i = 0; i < n; i++) {
    renderFrame(doc.frames[i], posOf(i, n), lut, i)
    out.set(lut, i * size)
  }

  return out
}


// ...and that as a .wav, which is the export
export const wavFromDoc = (d, size = RAW_SIZE, rate = 44100) =>
  WaveFile.write([docSamples(d, size)], rate, {'clm ': clm(size)})
