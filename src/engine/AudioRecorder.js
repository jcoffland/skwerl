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
    this.bytes  = 0
    this.active = false
  }


  get seconds() {return this.active ? this.ctx.currentTime - this.startT : 0}


  // onChunk(bytes, seconds) after every chunk, for whatever policy the caller
  // wants to apply -- a duration limit, a quota check, rotating to a new clip.
  start({mime, slice = 5000, onChunk = null}) {
    const dest = this.ctx.createMediaStreamDestination()

    this.mime     = mime
    this.onChunk  = onChunk
    this.bytes    = 0
    this.startT   = this.ctx.currentTime
    this.active   = true
    this.tap      = dest
    this.node.connect(dest)
    this.recorder = new MediaRecorder(dest.stream, {mimeType: mime})

    this.recorder.ondataavailable = e => {
      if (e.data.size) this.write(e.data)
    }

    this.recorder.start(slice)
  }


  write(chunk) {
    this.bytes += chunk.size
    this.queue  = this.queue.then(() => this.sink.write(chunk))
    this.onChunk?.(this.bytes, this.seconds)
  }


  // Resolves once every chunk has reached the sink and the sink is closed
  async stop() {
    if (!this.active) return 0
    this.active = false

    const sec = this.ctx.currentTime - this.startT

    if (this.recorder) {
      const done = new Promise(resolve => this.recorder.onstop = resolve)
      this.recorder.stop()
      await done
      this.recorder = null
    }

    this.tap?.disconnect()
    this.tap = null

    await this.queue
    await this.sink.close()

    return sec
  }
}
