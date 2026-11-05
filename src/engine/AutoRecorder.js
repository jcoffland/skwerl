import RecordingStore, {MIN_SECONDS}     from './RecordingStore.js'
import AudioRecorder, {recordFormat}    from './AudioRecorder.js'

// Records the whole time the engine runs, so nothing played is ever lost.  The
// capture itself is AudioRecorder's job; what lives here is the policy:
//
//  - One clip per engine session.  A pause holds it open rather than splitting
//    it: the take resumes where it stopped, with none of the pause in it.
//  - An hour is the cap when nobody is playing.  While there is input -- mouse,
//    keys or MIDI -- it keeps going, so a long session is never cut off
//    mid-take; once things go quiet it stops rather than rolling over into
//    another clip, or an engine left running overnight fills the list with
//    silence.  It stays armed: the next input starts a fresh take.
//  - Storage is finite, so when what is left of the origin's quota cannot hold
//    the next few minutes of the take, the oldest recordings go first, and
//    only if there is nothing left to drop does recording stop.  Room, not a
//    fraction: the quota is shared with the whole library, and 80% of it can
//    still be hours of audio.

const SLICE   = 5        // s of audio per stored chunk
const CAP     = 3600     // stop after this long, once input has gone quiet
const IDLE    = 60       // ...which means no input for this many seconds
const WAKE    = 1000     // ms of input before an idle stop takes up again
const AHEAD   = 300      // s of the take that must still fit
const FLOOR   = 64 << 20 // bytes that must still fit, however slow the take
const GUARD   = 6        // check the quota every N chunks
const EVENTS  = ['pointerdown', 'keydown', 'wheel']


// Names end up as filenames, so no colons.  The dialog shows the stored epoch
// rather than parsing this back.  An offline render names its clip the same way.
export const stamp = () => {
  const d = new Date
  const p = n => String(n).padStart(2, '0')

  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ` +
    `${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`
}


export default class AutoRecorder {
  constructor(engine) {
    this.engine    = engine
    this.format    = recordFormat(engine.ctx.sampleRate)
    this.lastInput = 0
    this.listen    = () => this.input()
    this.onMessage = () => {}

    // A take with a hole in it is worth knowing about: the page was too busy
    // to keep up, for longer than the ring holds (see AudioProcessor.record)
    engine.onRecLost = frames => this.onMessage(
      `Recording lost ${(frames / engine.ctx.sampleRate).toFixed(2)}s of ` +
      'audio: the page was too busy')
  }


  // Input is both what holds a take open and what takes one up again after an
  // idle stop.  Waking is deferred a moment so the click that stops the engine
  // doesn't open a take just to have it closed again.
  input() {
    this.lastInput = Date.now()
    if (this.armed && !this.waking)
      this.waking = setTimeout(() => this.wake(), WAKE)
  }


  get idle()    {return (Date.now() - this.lastInput) / 1000}
  get seconds() {return this.rec?.seconds ?? 0}
  get active()  {return !!this.rec}


  // MIDI counts as input, and a knob moved by a control surface counts as much
  // as a note played, so both listeners feed the same clock.
  watchMIDI(midi) {
    midi.on('note', this.listen)
    midi.on('control', this.listen)
  }


  // Before the transport starts, so the take has its first block
  async start(project) {
    if (this.rec) return
    this.project = project

    for (const type of EVENTS)
      document.addEventListener(type, this.listen, {capture: true,
        passive: true})

    this.input()
    this.opening = this.open()
    await this.opening

    // Off the critical path deliberately: this can prompt or go to disk, and
    // the take has already started by now.
    RecordingStore.persist().catch(() => {})
  }


  async stop() {
    for (const type of EVENTS)
      document.removeEventListener(type, this.listen, {capture: true})

    this.disarm()
    await this.close()
  }


  disarm() {
    clearTimeout(this.waking)
    this.waking = this.armed = null
  }


  // Take up again where an idle stop left off, with a clip of its own
  async wake() {
    this.disarm()
    if (this.rec) return

    this.opening = this.open()
    await this.opening
    this.onMessage('Auto-recording resumed')
  }


  // Nothing to hold: a halted transport puts nothing in the take.  Resuming is
  // input, though, so a resume does not rotate on the way back.
  resume() {this.input()}


  async open() {
    this.id      = null
    this.pending = []

    // Capture first, database second.  Creating the row means an IndexedDB
    // round trip, and waiting for that here would cost the head of the take,
    // so chunks arriving before the row exists wait in memory.
    this.rec = new AudioRecorder(this.engine, (seq, blob) => this.pending
      ? this.pending.push([seq, blob])
      : RecordingStore.append(this.id, seq, blob))

    this.rec.start(this.format, {slice: SLICE,
      onChunk: (bytes, sec, chunks) => this.onChunk(bytes, sec, chunks)})

    const fmt = await this.format
    const id  = await RecordingStore.create({
      name:    `${this.project} ${stamp()}`,
      project: this.project,
      mime:    fmt.mime,
      ext:     fmt.ext,
      slice:   SLICE,
    })

    // Drain with shift(), since a chunk can still arrive while this runs
    while (this.pending.length)
      await RecordingStore.append(id, ...this.pending.shift())

    this.pending = null
    this.id      = id
  }


  async close() {
    await this.opening        // a fast toggle off can land here mid-open

    const rec = this.rec
    if (!rec) return
    this.rec  = null

    const sec = await rec.stop()

    // A clip from an engine toggled straight back off isn't worth a slot
    if (sec < MIN_SECONDS) await RecordingStore.remove(this.id)
    else {
      await RecordingStore.finish(this.id, sec, rec.bytes)
      await RecordingStore.prune()
    }
  }


  // Not awaited by the recorder, so it guards against overlapping itself
  async onChunk(bytes, sec, chunks) {
    if (this.busy || this.id == null) return    // still buffering into pending
    this.busy = true

    try {
      // Keep the metadata current: a clip cut short by a crash is recovered
      // from what these say about it.
      await RecordingStore.update(this.id, {chunks, sec, size: bytes})

      // Capped with nobody playing: stop, and let the next input take it up
      // again.  Rolling straight into another clip would run all night.
      if (CAP <= sec && IDLE <= this.idle) {
        this.armed = true
        await this.close()
        this.onMessage('Auto-recording stopped — nothing played for a while')

      } else if (!(chunks % GUARD)) await this.guard(bytes / sec)

    } finally {this.busy = false}
  }


  // rate: bytes a second of the take so far
  async guard(rate) {
    const {usage, quota} = await RecordingStore.usage()
    if (!quota || Math.max(FLOOR, rate * AHEAD) < quota - usage) return

    const old = (await RecordingStore.list()).filter(r => r.id != this.id)

    if (old.length) {
      await RecordingStore.remove(old[old.length - 1].id)
      return this.onMessage('Recording storage full — dropped the oldest clip')
    }

    await this.stop()
    this.onMessage('Recording storage full — auto-recording stopped')
  }
}
