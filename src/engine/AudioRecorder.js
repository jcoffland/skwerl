// Capture from an audio node into whatever sink wants the bytes -- IndexedDB,
// for the automatic recording.  How long to keep going is the caller's
// business, which is what onChunk reports.
//
// Writes are chained rather than awaited in the callback: a slow sink would
// otherwise let the next chunk overtake the one still being written.
//
// Nothing here awaits before capture begins, so a caller can start recording
// without giving away the head of the take.

const AUTO_MIMES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus',
  'audio/mp4', 'audio/webm']

// Best compressed format this browser records.  WAV is never a candidate: an
// hour of it is gigabytes, and MediaRecorder doesn't offer it anyway.
export const autoMime = () => AUTO_MIMES.find(m =>
  MediaRecorder.isTypeSupported(m))


export const mimeExt = mime =>
  mime.startsWith('audio/mp4') ? 'm4a' :
  mime.startsWith('audio/ogg') ? 'ogg' : 'webm'


export default class AudioRecorder {
  // sink: {write(chunk), close()}
  constructor(ctx, node, sink) {
    this.ctx    = ctx
    this.node   = node
    this.sink   = sink
    this.queue  = Promise.resolve()
    this.bytes   = 0
    this.chunks  = 0
    this.active  = false
    this.running = false
    this.elapsed = 0
  }


  // Time captured, which is not wall-clock time: a paused take does not age
  get seconds() {
    return this.elapsed + (this.running ? this.ctx.currentTime - this.startT : 0)
  }


  // onChunk(bytes, seconds, chunks) after every chunk, for whatever policy the
  // caller wants to apply -- a duration limit, a quota check, rotating to a new
  // clip.
  start({mime, slice = 5000, onChunk = null}) {
    const dest = this.ctx.createMediaStreamDestination()

    this.mime     = mime
    this.onChunk  = onChunk
    this.bytes    = 0
    this.chunks   = 0
    this.elapsed  = 0
    this.startT   = this.ctx.currentTime
    this.active   = true
    this.running  = true
    this.tap      = dest
    this.node.connect(dest)
    this.recorder = new MediaRecorder(dest.stream, {mimeType: mime})

    this.recorder.ondataavailable = e => {
      if (e.data.size) this.write(e.data)
    }

    this.recorder.start(slice)
  }


  // Counted here, not in the sink: the sink's write is queued onto a microtask,
  // so a caller reading its own counter in onChunk is always one behind.
  write(chunk) {
    this.bytes += chunk.size
    this.chunks++
    this.queue  = this.queue.then(() => this.sink.write(chunk))
    this.onChunk?.(this.bytes, this.seconds, this.chunks)
  }


  // Hold the take open without capturing: the clip picks up where it left off
  // rather than carrying however long the pause lasted as silence.
  pause() {
    if (!this.running) return

    this.elapsed += this.ctx.currentTime - this.startT
    this.running  = false
    if (this.recorder?.state == 'recording') this.recorder.pause()
  }


  resume() {
    if (!this.active || this.running) return

    this.startT  = this.ctx.currentTime
    this.running = true
    if (this.recorder?.state == 'paused') this.recorder.resume()
  }


  // Resolves once every chunk has reached the sink and the sink is closed
  async stop() {
    if (!this.active) return 0

    const sec    = this.seconds
    this.elapsed = sec
    this.active  = false
    this.running = false

    // Unhook the tap before stopping, not after: waiting on `onstop` with the
    // node still feeding the stream leaves a live capture hanging off a context
    // the caller may be about to close, which crashes the renderer.
    this.tap?.disconnect()
    this.tap = null

    if (this.recorder) {
      const done = new Promise(resolve => this.recorder.onstop = resolve)
      this.recorder.stop()
      await done
      this.recorder = null
    }

    await this.queue
    await this.sink.close()

    return sec
  }
}
