// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What the wave views draw.  Two things are checked here:
//
//  - a source's peaks are the real min/max of what that column covers, at every
//    level of the pyramid.  A view that draws a peak the samples never reached
//    is a view you cannot cut a click out of.
//  - the Sampler's decimated envelope spans exactly [0, recLen).  It used to
//    cover vizRes * floor(recLen / vizRes) samples and get stretched across the
//    whole plot, so the waveform sat wide of the markers -- which address the
//    real length -- and the end marker had to go somewhere left of the click it
//    was meant to cut.  At 4800 samples that is 17%, and the last 704 samples
//    were not drawn at all.
//
//   node test/wave.js       (regenerate test/.work first: test/build.sh)
import {ChannelSource, EnvelopeSource, clampView}
  from '../src/ui/kinds/sample/samplePeaks.js'
import {PAD} from '../src/ui/editor/Axis.js'
import Sampler from './.work/audio/Sampler.js'
import {sampleWindow} from './lib/harness.js'
import {check, done} from './lib/check.js'

// --- Sources ---------------------------------------------------------------
const RATE = 48000
const N    = 100000

// Something with structure at every scale: a sweep, plus one spike no envelope
// is allowed to lose
const left = new Float32Array(N)
for (let i = 0; i < N; i++) left[i] = Math.sin(i * i * 1e-7) * (i / N)
left[73210] = -1

const right = left.map(v => -v * 0.5)
const src   = new ChannelSource([left, right], RATE)

check('a channel source knows what it was given',
  src.channels == 2 && src.length == N && src.rate == RATE,
  `${src.channels}ch ${src.length} @${src.rate}`)


// Brute force over exactly the range a column covers
const brute = (data, from, to) => {
  let min = 1, max = -1

  const end = Math.min(to, data.length)

  for (let i = Math.max(0, Math.floor(from)); i < end; i++) {
    if (data[i] < min) min = data[i]
    if (max < data[i]) max = data[i]
  }

  return max < min ? [0, 0] : [min, max]
}


// Every span from the whole thing down to below one sample a pixel, which is
// where the pyramid stops and the samples themselves are drawn
const [floor, ceiling] = brute(left, 0, N)

for (const span of [N, N / 4, 20000, 4000, 900, 300, 64]) {
  const cols = 300
  const from = Math.min(72000, N - span)
  const out  = new Float32Array(cols * 2)
  let short  = 0
  let made   = 0

  src.peaks(0, from, from + span, cols, out)

  for (let x = 0; x < cols; x++) {
    const at = from + x * span / cols
    const [min, max] = brute(left, at, at + span / cols)

    // The pyramid answers in whole buckets, so a column takes in a little
    // either side: it may report MORE than it covers but never less, and
    // never anything the signal does not reach somewhere
    short = Math.max(short, out[x * 2] - min, max - out[x * 2 + 1])
    made  = Math.max(made, floor - out[x * 2], out[x * 2 + 1] - ceiling)
  }

  check(`peaks over ${span} samples lose nothing in the column`,
    short <= 0, short ? `short by ${short.toExponential(2)}` : '')
  check(`...and invent nothing the signal never reached`,
    made <= 0, made ? `over by ${made.toExponential(2)}` : '')
}


// The spike, at a zoom where one column is thousands of samples
const wide = new Float32Array(512 * 2)
src.peaks(0, 0, N, 512, wide)
let deepest = 0
for (let x = 0; x < 512; x++) deepest = Math.min(deepest, wide[x * 2])

check('...and a one-sample spike survives the whole-clip zoom',
  deepest == -1, `${deepest}`)

// Channel 1 is not channel 0: it is the same signal halved and inverted, so
// the spike comes back as a peak of +0.5 and nothing goes below -0.5
const other = new Float32Array(512 * 2)
src.peaks(1, 0, N, 512, other)
let highest = -1
for (let x = 0; x < 512; x++) highest = Math.max(highest, other[x * 2 + 1])

check('...on the channel it is on, and not the other one',
  highest == 0.5, `${highest}`)


// --- The worker's envelope -------------------------------------------------
// Channel-major signed extremes, which is what Sampler.update sends
// Values exactly representable as float32, so the reads compare
const env = new Float32Array(8)
env.set([0, 0.5, -0.75, 0.25], 0)    // ch 0
env.set([0, 0, 0, 1], 4)             // ch 1

const es  = new EnvelopeSource(env, 2)
const eo  = new Float32Array(4 * 2)

check('an envelope counts in buckets', es.length == 4 && !es.rate,
  `${es.length} buckets`)

// A bucket's extreme keeps its sign and the column runs from zero out to it,
// so a positive bucket has a zero floor and a negative one a zero ceiling
es.peaks(0, 0, 4, 4, eo)
check('...one column a bucket reads it back',
  eo[3] == 0.5 && eo[4] == -0.75 && eo[5] == 0 && eo[7] == 0.25,
  [...eo].join())

es.peaks(0, 0, 4, 2, eo)
check('...and a column of two takes the extreme of both',
  eo[0] == 0 && eo[1] == 0.5 && eo[2] == -0.75 && eo[3] == 0.25,
  [...eo].join())

check('...with nothing to zoom into', es.minSpan == es.length)


// --- The view window -------------------------------------------------------
// A view may hang over either end by PAD of ITSELF and no further: a margin,
// so a marker on zero or on the last frame is a whole marker and not half of
// one against the edge (Joseph, 2026-09-23).  A share of the span, so it is the
// same margin at every zoom.
const hang = v => (v.end - v.start) * PAD
const near = (a, b) => Math.abs(a - b) < 1e-6

const out = clampView(-9e9, -9e9 + 1000, src)
check('a view panned far before zero stops a margin short of it',
  near(out.start, -hang(out)), JSON.stringify(out))
const past = clampView(9e9, 9e9 + 1000, src)
check('...and one panned far past the end, a margin past it',
  near(past.end, N + hang(past)), JSON.stringify(past))
check('...and never narrower than can be drawn',
  clampView(100, 104, src).end - clampView(100, 104, src).start == src.minSpan)

const broad = clampView(-9e9, 9e9, es)
check('...or wider than there is, plus its margin at each end',
  near(broad.start, -hang(broad)) && near(broad.end, es.length + hang(broad)),
  JSON.stringify(broad))


// --- The Sampler's envelope spans what the markers address -----------------
const REC = 4800

// The waveform is one of two things it publishes; the play position is the
// other, and both land here
const sent = new Map
const ctx  = {rate: RATE, voices: [{active: false}], lastVoice: 0,
  update: (index, bytes) => sent.set(index, bytes)}

const samp = new Sampler(ctx, 1 << 16)
const tone = new Float32Array(REC)
tone[REC - 100] = 1                  // a click in the tail, near the very end

// Handed over the way MediaResolve hands one over, which is the only way a
// component takes audio: a window descriptor (see algo/SampleWindow.of)
samp.onEdit({data: {_window: sampleWindow([tone, tone])}})

const config = {state: {waveform: {_index: 7}, position: {_index: 8}}}
samp.update(config, ctx)

check('the sampler publishes its envelope', sent.has(7),
  `indexes ${[...sent.keys()].join()}`)

const viz  = new Float32Array(sent.get(7).buffer, 0, samp.vizRes * 2)
const hits = [...viz.subarray(0, samp.vizRes)]
  .map((v, i) => v ? i : -1).filter(i => 0 <= i)

// Where it must land: the bucket covering that sample, on the real length
const want = Math.floor((REC - 100) / (REC / samp.vizRes))

check('...covering the recorded length, not a floored multiple of it',
  hits.length == 1 && hits[0] == want,
  `bucket ${hits.join()} of ${samp.vizRes}, wanted ${want}`)

// The old floored step covered 1024 * floor(4800/1024) = 4096 samples, so a
// click at 4700 was past the end of what it drew
check('...which the floored step it replaced did not reach',
  samp.vizRes * Math.floor(REC / samp.vizRes) < REC - 100,
  `covered ${samp.vizRes * Math.floor(REC / samp.vizRes)} of ${REC}`)

// The same marker fraction has to hit the same place in both
const frac = (REC - 100) / REC
check('...so a marker and the wave agree on where a sample is',
  Math.abs(frac * samp.vizRes - want) < 1,
  `${(frac * samp.vizRes).toFixed(1)} vs bucket ${want}`)

done('wave')
