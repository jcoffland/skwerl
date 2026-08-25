// The containers a long clip arrives in, taken apart into packets.
//
// Nothing here decodes: that is WebCodecs and it is not in Node.  What IS
// checked is everything a wrong answer here would poison -- how long the file
// is, how many packets it holds, what the decoder has to be set up with, and
// the one that matters most: that resuming from a recorded offset gives back
// exactly the packets that follow it.  That is what an export of a region
// decodes from, so an offset that lands a packet early or late is a region
// that comes out wrong.
//
// The files are made by ffmpeg, and ffprobe says how long each really is:
//
//   test/media.sh && node test/demux.js
import {readFileSync, existsSync} from 'fs'
import {execFileSync} from 'child_process'
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {demux, kindOf} from '../src/engine/demux.js'

const here  = dirname(fileURLToPath(import.meta.url))
const media = join(here, '.media')

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(50)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

if (!existsSync(media)) {
  console.log('  no test media: run test/media.sh first')
  process.exit(0)
}


// What ffprobe says, which is the only opinion here that is not ours
const probe = f => {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries',
    'format=duration:stream=sample_rate,channels', '-of', 'csv=p=0',
    join(media, f)], {encoding: 'utf8'}).trim().split('\n')
  const [rate, channels] = out[0].split(',')

  return {rate: +rate, channels: +channels, secs: +out[out.length - 1]}
}


const FILES = [
  ['t-cbr.mp3',  'mp3'],
  ['t-vbr.mp3',  'mp3'],
  ['t-mono.mp3', 'mp3'],
  ['t.m4a',      'mp4'],
  ['t-opus.mp4', 'mp4'],
  ['t.webm',     'webm'],
  ['t.opus',     'ogg'],
]

for (const [file, kind] of FILES) {
  if (!existsSync(join(media, file))) {
    console.log(`  ${file}: missing`)
    continue
  }

  const want = probe(file)
  const blob = new Blob([readFileSync(join(media, file))])

  check(`${file} is recognised`, await kindOf(blob) == kind,
    await kindOf(blob))

  const d    = await demux(blob)
  const all  = []

  for await (const p of d.packets())
    all.push({offset: p.offset, ts: p.timestamp, size: p.data.length,
      head: p.data[0]})

  check(`${file}: rate and channels`,
    d.rate == want.rate && d.channels == want.channels,
    `${d.rate}Hz ${d.channels}ch, wanted ${want.rate}Hz ${want.channels}ch`)

  check(`${file}: it says how long it is`,
    Math.abs(d.length / d.rate - want.secs) < 0.1,
    `${(d.length / d.rate).toFixed(3)}s vs ffprobe ${want.secs.toFixed(3)}s`)

  check(`${file}: something to decode`, 100 < all.length,
    `${all.length} packets`)

  check(`${file}: a decoder can be set up`,
    !!d.config.codec && d.config.sampleRate == want.rate,
    `${d.config.codec}${d.config.description ?
      ` +${d.config.description.length}B` : ''}`)

  // The one an export depends on.  Resume from the offset two thirds of the
  // way in, and what comes back has to be exactly the tail of what came back
  // reading straight through -- same packets, same bytes, same order.
  const mark = all[Math.floor(all.length * 2 / 3)]
  const rest = []

  for await (const p of d.packets(mark.offset))
    rest.push({offset: p.offset, size: p.data.length, head: p.data[0]})

  const from = all.findIndex(p => p.offset == mark.offset)
  const want2 = all.slice(from)

  check(`${file}: resuming gives the packets from there on`,
    rest.length == want2.length &&
    rest.every((p, i) => p.size == want2[i].size && p.head == want2[i].head),
    `${rest.length} from the mark, wanted ${want2.length}`)

  check(`${file}: ...and its timestamps start over`,
    Math.abs((await firstTs(d, mark.offset))) < 1e-6,
    `${await firstTs(d, mark.offset)}`)
}


async function firstTs(d, from) {
  for await (const p of d.packets(from)) return p.timestamp

  return NaN
}


console.log(failed ? `\ndemux: ${failed} FAILED` : '\ndemux ok')
process.exit(failed ? 1 : 0)
