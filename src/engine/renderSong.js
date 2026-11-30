// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Renders the project to a clip in the recordings, faster than real time.
//
// The audio comes from RenderWorker, which drives the shipping engine with no
// audio clock and encodes what it produces; what lives here is everything that
// needs the main thread: the media a project only references, the store row and
// the writing.
//
// A render lands in the same list as an automatic recording, being the same
// kind of thing.  A WAV is written as it arrives, the way a recording is; how
// long it will be is not known ahead of it -- a song's end is a number of bars,
// and what the tempo does through them is the graph's business -- so the header
// goes out with an estimate and is rewritten with the truth at the end.  Chunk
// 0 is keyed like any other, so writing it again replaces it (LibraryStore).  A
// compressed format cannot be muxed before its last packet, so that one arrives
// whole and is written once.

import RenderWorkerURL from './RenderWorker.js?worker&url'
import recordings, {RENDERS} from './RecordingStore.js'
import resolveMedia    from './MediaResolve.js'
import {expandRefs}    from './Libraries.js'
import {stamp}         from './mediaPath.js'
import {findFormat}    from './encode.js'
import {wavHeader}     from './wav.js'

const CHANNELS = 2

// A tempo the graph drives can be arbitrarily slow, so a render is bounded by
// something other than the song: an hour, as an automatic recording is.
const MAX_SECONDS = 3600

// `_` keys are caches -- a message index, a port's scaler -- and the worker
// builds its own.  This also takes the graph out of Vue's proxies, which cannot
// be posted.
const clean = o => JSON.parse(JSON.stringify(o, (k, v) =>
  k.startsWith('_') ? undefined : v))


// The graph the render worker runs.  A linked library component is stored as a
// reference -- the project holds its face, the library holds what it is made of
// -- and an engine needs the whole tree, so the references are expanded here.
// App.command does this for the playing engine and calls itself the single
// funnel; a render is a second engine, and this is its funnel.  Also why it
// happens before the media is collected: a sample loaded by a component inside
// a library compound is not reachable until the compound is.
function prepare(project) {
  const graph = clean({components: project.components,
    connections: project.connections})

  for (const config of Object.values(graph.components || {}))
    if (expandRefs(config).length)
      throw new Error('Missing library component')

  return graph
}


// Roughly how many frames a span comes to.  Exact for one in seconds;
// for one in beats it is the tempo the song starts at, and what the tempo does
// once the graph owns it cannot be known from here -- which is the whole reason
// a song's end can be set in bars.  Used for the header a crashed render leaves
// behind, never to decide when to stop.
export const estimateFrames = (length, timed, bpm, rate) =>
  Math.max(1, Math.round((timed ? length : length * 60 / bpm) * rate))


// What the render worker needs that only the main thread can get: a project's
// samples and wavetables are fetched, decoded and handed to the component that
// asked (see MediaResolve), so they are collected here and sent with the graph.
// Its own cache, since the worker holding them is not the one playing.
//
// `offline` is what stops a sample too long to hold being put on the page
// worker as well: the render is not realtime, so it fills its own window and
// waits for the pages between blocks, and two fillers would race for the same
// slots (see samplePages.openPaged, RenderWorker).
async function collectMedia(graph, rate) {
  const media = []

  await resolveMedia(graph, {
    offline: true,
    ctx: {sampleRate: rate},
    previewEdit: (id, patch, port) => media.push({id, patch, port}),
  }, '', new Map())

  return media
}


// What a render is called unless it is given a name
export const renderName = project => `${project} render ${stamp()}`


// `project` is what App.getProject() returns.  `start` and `end` bound what is
// rendered -- the whole song, or a marked region -- in beats or in seconds when
// `timed`, exactly as the transport takes them.  `fmt` is a format id (see
// encode.js), and `name` what the recording is called.  Resolves to the
// finished recording's id.
export default async function renderSong(project, opts = {}) {
  const {start = 0, end, timed = false, timeSig = '4/4', rate = 48000,
    nVoices = 4, fmt = 'wav', name = renderName(project.project),
    onProgress = () => {}, stopped = () => false} = opts
  const format = findFormat(fmt)
  const bpm    = project.bpm
  const est    = estimateFrames(end - start, timed, bpm, rate)

  const graph = prepare(project)
  const media = await collectMedia(graph, rate)

  const id = await recordings.create({
    name,
    project: project.project,
    mime:    format.mime,
    ext:     format.ext,
  }, RENDERS)

  // Chunk 0 is the WAV header; the PCM follows it.  Its size is the estimate
  // until the render says otherwise, so a clip a crash leaves behind still
  // plays.
  const header = frames =>
    recordings.append(id, 0, new Blob([wavHeader(frames * CHANNELS * 2,
      CHANNELS, rate)]))

  let seq  = 1
  let size = format.codec ? 0 : wavHeader(0).byteLength
  const write = async pcm => {
    await recordings.append(id, seq++, new Blob([pcm]))
    size += pcm.byteLength
  }

  const worker = new Worker(RenderWorkerURL, {type: 'module'})

  // Chunks are appended in order, so each write waits for the last: they arrive
  // faster than IndexedDB takes them, and overlapping them would interleave a
  // clip.
  let queue  = Promise.resolve()
  let frames = 0

  // Listened to before anything else is awaited.  A worker that fails while it
  // loads fires `error` straight away, and attaching this later drops it on the
  // floor -- which does not fail the render, it hangs it.
  const done = new Promise((resolve, reject) => {
    worker.onerror = e =>
      reject(new Error(e.message || 'Render worker failed to start'))
    worker.onmessageerror = () => reject(new Error('Render worker sent junk'))

    worker.onmessage = ({data}) => {
      switch (data.status) {
      case 'chunk':
        queue = queue.then(() => write(data.pcm)).catch(reject)
        break
      case 'progress':
        // Where a cancel lands, which is the only place it can: nothing in the
        // worker's render loop is listening, so only terminate() ends it --
        // left running it renders the song out and keeps the clip.
        if (stopped()) {
          worker.terminate()
          return reject(new DOMException('Render cancelled', 'AbortError'))
        }

        onProgress(data.fraction)
        break
      case 'complete':
        frames = data.frames
        queue.then(resolve, reject)
        break
      // A compressed render, muxed whole: it is the whole clip, so it goes in
      // as chunk 0 with nothing before or after it
      case 'file':
        frames = data.frames
        size   = data.blob.size
        queue  = queue.then(() => recordings.append(id, 0, data.blob))
        queue.then(resolve, reject)
        break
      case 'failed':
        reject(new Error(data.error))
        break
      }
    }
  })

  try {
    if (!format.codec) await header(est)

    worker.postMessage({graph, media, bpm, rate, nVoices, start, end, timed,
      timeSig, fmt, maxFrames: MAX_SECONDS * rate})
    await done

    // What it turned out to be, now that the song has run
    if (!format.codec) await header(frames)
    await recordings.finish(id, frames / rate, size)
    onProgress(1)

    return id

  } catch (e) {
    // The worker goes first, so no chunk can arrive after the row is gone; a
    // write already queued still has to land before it, or it writes one back.
    // What is left half-written would otherwise come back as a clip, since
    // recover() closes out anything unfinished on the next load.
    worker.terminate()
    await queue.catch(() => {})
    await recordings.remove(id).catch(() => {})
    throw e

  } finally {worker.terminate()}
}
