// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// FLAC, against the wav each file was made from.
//
// The oracle is free here and exact: FLAC is lossless, so a file encoded from
// a wav must decode to the very samples that wav holds -- not close, the same.
// A decoder that is subtly wrong (a predictor rounded the wrong way, a wasted
// bit dropped, a partition boundary off by one) fails that immediately, while
// still sounding like the music.
//
// What the files cover is the corners a sine never reaches: noise, which is
// where a partition escapes to raw samples; silence, which is a constant
// subframe; low bits that are all zero, which is the wasted-bits count; and
// every sample depth the format allows through ffmpeg and the flac tool.
//
// The streaming side is checked against the whole-file decode, and then the
// part everything downstream rests on: that a block's token is somewhere the
// file really can be picked up again, exactly (see engine/SampleCache.js).
//
//   test/media.sh && node test/flac.js
import {readFileSync, existsSync} from 'fs'
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import FlacFile   from '../src/algo/FlacFile.js'
import readAudio  from '../src/algo/audioFile.js'
import openSource from '../src/engine/audioSource.js'
import {check, done} from './lib/check.js'

const here  = dirname(fileURLToPath(import.meta.url))
const media = join(here, '.media')

if (!existsSync(join(media, 't.flac'))) {
  console.log('  no test media: run test/media.sh first')
  process.exit(0)
}

const has = f => existsSync(join(media, f))


// Every flac, with the wav it was encoded from
const FILES = [
  ['t.flac',      't.wav'],        // 16-bit stereo
  ['t12.flac',    't.wav'],        // ...the same, squeezed as hard as it goes
  ['t-mono.flac', 't-mono.wav'],   // one channel, so no stereo difference
  ['t24.flac',    't24.wav'],
  ['f8.flac',     'w8.wav'],
  ['n.flac',      'n.wav'],        // noise: raw partitions
  ['sil.flac',    'sil.wav'],      // silence: constant subframes
  ['wasted.flac', 'wasted.wav'],   // low bits all zero
]


// The worst difference between two sets of channels, and how many samples are
// not identical
function diff(a, b) {
  let worst = 0
  let bad   = 0

  for (let c = 0; c < a.length; c++)
    for (let i = 0; i < a[c].length; i++) {
      const d = Math.abs(a[c][i] - (b[c]?.[i] ?? 0))

      if (d) bad++
      worst = Math.max(worst, d)
    }

  return {worst, bad}
}


for (const [file, from] of FILES) {
  if (!has(file)) {console.log(`  ${file.padEnd(52)} skipped`); continue}

  const flac = FlacFile.parse(readFileSync(join(media, file)))
  const want = from && readAudio(readFileSync(join(media, from)))

  check(`${file}: read`, 0 < flac.channels[0].length,
    `${flac.channels.length}ch ${flac.bits}-bit @${flac.rate}, ` +
    `${flac.channels[0].length} samples`)

  if (!want) continue

  check(`${file}: it is the file it was made from`,
    flac.rate == want.rate && flac.channels.length == want.channels.length &&
    flac.channels[0].length == want.channels[0].length,
    `${flac.channels.length}ch ${flac.channels[0].length} vs ` +
    `${want.channels.length}ch ${want.channels[0].length}`)

  // Lossless means lossless: not near, the same
  const {worst, bad} = diff(flac.channels, want.channels)

  check(`${file}: sample for sample`, !bad,
    bad ? `${bad} differ, worst ${worst.toExponential(2)}` : 'exact')
}


// --- The streaming side ----------------------------------------------------
//
// A whole file arrives as blocks, and what they hold has to be the same audio
// the one-shot decode gave -- that is what an import writes to disk.
for (const file of ['t.flac', 'n.flac', 't24.flac']) {
  if (!has(file)) continue

  const bytes = readFileSync(join(media, file))
  const whole = FlacFile.parse(bytes)
  const src   = await openSource(new Blob([bytes]))

  check(`${file}: the container says what it is`,
    src.kind == 'flac' && src.rate == whole.rate &&
    src.channels == whole.channels.length &&
    src.length == whole.channels[0].length,
    `${src.kind} ${src.channels}ch @${src.rate}, ${src.length} samples`)

  const out = Array.from({length: src.channels},
    () => new Float32Array(src.length))
  const marks = []
  let at = 0

  for await (const b of src.blocks()) {
    marks.push({at, token: b.token})
    for (let c = 0; c < src.channels; c++) out[c].set(b.chans[c], at)
    at += b.len
  }

  check(`${file}: the blocks are the file`, at == src.length &&
    !diff(out, whole.channels).bad, `${at} of ${src.length} samples`)

  // ...and the part an export of a trimmed region rests on: a token is a
  // frame, and reading from one starts on the sample the mark says it does
  const mark = marks[Math.floor(marks.length * 0.6)]
  const again = await openSource(new Blob([bytes]))
  let bad = 0
  let got = 0

  for await (const b of again.blocks(mark.token)) {
    for (let c = 0; c < src.channels; c++)
      for (let i = 0; i < b.len; i++)
        if (b.chans[c][i] != out[c][mark.at + got + i]) bad++

    got += b.len
    if (200000 < got) break
  }

  check(`${file}: resuming at a token is exact`, !bad && 0 < got,
    `${got} samples from ${mark.at}, ${bad} wrong`)
}


// --- A stream that never said how long it was ------------------------------
//
// Zero there would be read as "no time at all", and a long file would go down
// the path that holds the whole thing rather than the one that pages it (see
// SampleCache.clipSeconds).  So it is estimated, and what is checked is that the
// estimate is close and that every sample still comes out.
if (has('stream.flac')) {
  const bytes = readFileSync(join(media, 'stream.flac'))
  const want  = readAudio(readFileSync(join(media, 't.wav')))
  const src   = await openSource(new Blob([bytes]))
  const real  = want.channels[0].length

  check('a length nobody wrote down is estimated',
    FlacFile.head(bytes).info.samples === 0 &&
    Math.abs(src.length - real) < real / 50,
    `${src.length} for ${real}`)

  const out = Array.from({length: src.channels}, () => [])
  let got   = 0

  for await (const b of src.blocks()) {
    for (let c = 0; c < src.channels; c++) out[c].push(b.chans[c])
    got += b.len
  }

  check('...and the whole of it is read anyway', got == real,
    `${got} of ${real}`)

  const flat = out.map(parts => {
    const all = new Float32Array(got)
    let at    = 0
    for (const p of parts) {all.set(p, at); at += p.length}
    return all
  })

  check('...sample for sample', !diff(flat, want.channels).bad)
}


// --- What a bad offset does ------------------------------------------------
//
// The index is written by one version of this and read back by the next, so a
// token that is not a frame has to be caught rather than decoded into noise.
// The header's CRC is what catches it (see algo/FlacFile.js).
{
  const bytes = readFileSync(join(media, 't.flac'))
  const head  = FlacFile.head(bytes)
  let threw   = 0

  for (const off of [1, 2, 3, 5, 9]) {
    try {FlacFile.frame(bytes, head.at + off, head.info)}
    catch (e) {threw++}
  }

  check('a token that is not a frame is refused', threw == 5, `${threw} of 5`)

  // A prefix short of the whole of the metadata is not an error, it is a read
  // that has to go back for more -- a picture block can be megabytes
  check('metadata short of the first frame asks for more',
    FlacFile.head(bytes.subarray(0, 20)) === null)

  check('...and the whole of it says where the frames start',
    head.at < bytes.length && 0 < head.info.samples,
    `${head.at} bytes of metadata`)
}


done('flac')
