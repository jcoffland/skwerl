// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import AudioProcessorURL from './AudioProcessor.js?worker&url'
import ProfileClockURL   from './ProfileClockWorker.js?worker&url'
import MsgQueue          from './MsgQueue.js'
import MsgType           from './MsgType.js'
import RingBuffer        from './RingBuffer.js'
import AudioComponent    from './AudioComponent.js'
import ComponentRegistry, {placeableTypes} from './ComponentRegistry.js'
import MIDIHandler       from './MIDIHandler.js'
import GamepadHandler    from './GamepadHandler.js'
import AudioHandler      from './AudioHandler.js'
import {newCompound}     from './Compound.js'
import {setFace as applyFaceFile, dropFace, configFor, schemaOnly}
  from './faces.js'
import {openTake, endTake} from './samplePages.js'
import {sentSamples}     from './MediaResolve.js'
import {GATE, RES, WORDS} from './ProfileClock.js'
import WaveKernel from '../algo/WaveKernel.js'
import FFT               from '../algo/FFT.js'


const FADE = 0.08   // s, either side of the transport (see AudioProcessor.ramp)
const REC  = 1 << 20  // floats in the record ring: ~10s of stereo at 48k

// A message index the audio thread could have handed out (see MsgIndexMap: they
// start at 1).  Everything the UI addresses a port by is a `_index` off a config,
// and one that is missing is `undefined` -- which the queue would write as a 0
// and the worker would warn about, so it is checked before it gets there rather
// than after.
const isIndex = i => Number.isInteger(i) && 0 < i

// How long a control's value takes to ramp in, ms: over the gap since the
// last one, so a drag's moves join up -- unless that gap is longer than GAP,
// which is a new gesture (or a stalled UI) and takes the first move's RAMP
// (see sendValue)
const RAMP = 10
const GAP  = 50


// A value with its arrays and plain objects copied, so it can be posted: a
// view auditions what it read off reactive state, and a Vue proxy cannot be
// cloned -- the audition was lost without a word, and a cancel left the drag
// playing.  A proxy reports its target's prototype, so it is walked like the
// object it wraps.  Anything else goes as it is: typed arrays, which Vue never
// wraps, and a take's ring buffer (see onTake).
const plain = v => Array.isArray(v) ? v.map(plain)
  : v && Object.getPrototypeOf(v) == Object.prototype
    ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)])) : v


// What a command carries, with every class face taken out of it (see
// faces.schemaOnly)
const withoutLayout = (cmd, data) => {
  if (cmd == 'add-comp' && data?.config)
    return {...data, config: schemaOnly(data.config)}

  if (cmd == 'load' && data?.components)
    return {...data, components: Object.fromEntries(
      Object.entries(data.components).map(([id, c]) => [id, schemaOnly(c)]))}

  return data
}


export default class AudioEngine {
  constructor() {
    this.ctx          = null
    this.node         = null
    this.halts        = new Map()  // tag -> done, for a pending halt()
    this.haltTag      = 0
    this.initialized  = false
    this.sentAt       = new Map    // index -> when sendValue last sent it
    this.msgs         = {}
    this.components   = []
    this.dumps        = new Map()  // tag -> resolve, for a pending dump()
    this.dumpTag      = 0
    this.midiHandler  = new MIDIHandler
    this.padHandler   = new GamepadHandler
    this.audioHandler = new AudioHandler
    this.clock        = null   // profiling clock, while it is switched on
    this.clockWorker  = null

    // Load component types.  The palette is drawn, so these carry a face --
    // getConfig alone is the schema (see engine/faces.js, configFor).
    for (const type of placeableTypes())
      this.components.push(configFor(type))

    this.components.push(newCompound())   // palette entry for a blank compound
  }


  // A face file written or taken away while the app runs (see engine/faces.js).
  // Two copies of what is on disk have to move together, or a saved layout
  // shows in one place and not another: this thread's, which is what the editor
  // and the palette read, and the palette ENTRY, already built from the old one.
  //
  // The worker has no third copy to keep in step.  A face is laid out here and
  // nowhere else, so nothing has to be shipped down to it.
  //
  // `face` null takes it away.
  setFace(type, face) {
    if (face) applyFaceFile(type, face)
    else dropFace(type)

    const at = this.components.findIndex(c => c.type == type)
    if (0 <= at) this.components[at] = configFor(type)
  }


  async init() {
    if (this.initialized) return

    // Allocate buffers/queues
    const readBuf  = RingBuffer.allocate(1 << 24)
    const writeBuf = RingBuffer.allocate(1 << 16)
    this.readQ     = new MsgQueue(new RingBuffer(readBuf),  true)
    this.writeQ    = new MsgQueue(new RingBuffer(writeBuf), false)

    // What was played, unfaded, for the recorder to take (see AudioRecorder)
    const recBuf   = RingBuffer.allocate(REC, Float32Array)
    this.recQ      = new RingBuffer(recBuf, Float32Array)

    // Load WASM
    const fftWASM  = await FFT.load()
    const wtWASM   = await WaveKernel.load()

    // Create audio context
    this.ctx = new AudioContext()
    await this.ctx.audioWorklet.addModule(AudioProcessorURL)

    const opts = {
      numberOfInputs:     1,
      numberOfOutputs:    1,
      outputChannelCount: [2],
      processorOptions:   {readBuf: writeBuf, writeBuf: readBuf, recBuf, fftWASM,
        wtWASM, fade: FADE}
    }

    this.node = new AudioWorkletNode(this.ctx, 'audio-processor', opts)
    this.node.connect(this.ctx.destination)
    this.node.port.onmessage = e => this.onPortMessage(e)

    // Get audio access and connect
    await this.audioHandler.init()
    await this.connectAudioInput()

    // Get MIDI access
    await this.midiHandler.init()
    // Dropped rather than posted while the engine is down: a note landing
    // between here and `initialized` below, or after a halt tore the chain
    // down, would otherwise throw out of onmidimessage with nothing to catch it
    this.midiHandler.on('note', data => {
      if (this.initialized) this.post('note', data)
    })

    // No permission and nothing to await: a pad does not appear until the user
    // presses a button on it, and that is what starts the polling
    this.padHandler.init()

    // Start message queue
    this.block = new Uint8Array(1 << 20)
    this.readMsgQueue()

    this.initialized = true
  }


  // Switching device drops the old one: its tracks hold the microphone open,
  // and a second source would simply sum into the first.
  releaseAudioInput() {
    this.inSource?.disconnect()
    this.inStream?.getTracks().forEach(t => t.stop())
    this.inSource = this.inStream = null
  }


  // `exact`, because a bare deviceId is an *ideal* constraint: a device that has
  // gone, or one the browser would rather not open, silently comes back as the
  // default instead, and a live track from the wrong device looks like a dead
  // one from the right device.  Failing here is caught and reported below.
  async connectAudioInput(id) {
    this.releaseAudioInput()

    try {
      this.inStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(id && {deviceId: {exact: id}}),
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl:  false,
        }
      })

      this.inSource = this.ctx.createMediaStreamSource(this.inStream)
      this.inSource.connect(this.node)
    } catch (e) {console.log('Could not access audio input', e)}
  }


  // Give the audio hardware back.  Vite replaces the root component on every
  // edit, and each one that leaves its context, worklet and 16MB ring buffer
  // behind gets closer to the renderer's limit -- a few saves take the tab down.
  // Per component CPU measurement.  Its clock is a worker that never sleeps for
  // long (see ProfileClock), so it costs real CPU and nothing runs until this
  // is switched on.
  setProfiling(on) {
    if (on == !!this.clockWorker) return

    if (!on) {
      Atomics.store(this.clock, GATE, 1)
      Atomics.notify(this.clock, GATE)
      this.clockWorker.terminate()
      this.clock = this.clockWorker = null
      return this.post('profile', null)
    }

    const sab        = new SharedArrayBuffer(WORDS * 4)
    this.clock       = new Int32Array(sab)
    this.clockWorker = new Worker(ProfileClockURL, {type: 'module'})
    this.clockWorker.postMessage(sab)
    this.post('profile', sab)
  }


  // What the clock resolves to in microseconds, once it has measured itself --
  // a few where it can sleep between updates, ~1ms where it had to spin.
  clockRes() {return this.clock ? Atomics.load(this.clock, RES) / 1000 : 0}


  async close() {
    if (!this.initialized) return
    this.setProfiling(false)     // before the post below stops being allowed
    this.initialized = false

    cancelAnimationFrame(this.aid)
    this.releaseAudioInput()
    this.midiHandler.close()
    this.padHandler.close()
    this.node?.port.close()
    this.node?.disconnect()

    try {await this.ctx?.close()}
    catch (e) {console.log('Closing audio context:', e.message)}
  }


  // A missing sink must not escape: setDevices() would abort and take MIDI with
  // it.  Even 'default' is absent when the browser's device list is empty.
  async connectAudioOutput(id = 'default') {
    try {await this.ctx.setSinkId(id)}
    catch (e) {console.log('Could not set audio output', e)}
  }
  async connectMIDIInput(dev)  {this.midiHandler.setInput(dev)}
  async connectMIDIOutput(dev) {this.midiHandler.setOutput(dev)}


  async setDevices(settings) {
    await this.connectAudioInput(settings.audio.input)
    await this.connectAudioOutput(settings.audio.output)
    this.connectMIDIInput(settings.midi.input)
    this.connectMIDIOutput(settings.midi.output)
  }


  // Nothing to listen to on a port the audio thread never registered.  Dropped
  // here rather than left to make a mailbox of its own: keyed by `undefined` it
  // would be re-armed as index 0 on every rebuild (see resubscribe), and the
  // view holding it would wait for messages that cannot arrive.
  addMsgListener(index, cb) {
    if (!isIndex(index)) return
    if (this.msgs[index] == undefined) this.msgs[index] = {listeners: []}
    const mailbox = this.msgs[index]

    mailbox.listeners.push(cb)
    // Replay the last cached message so a late-mounting listener (e.g. a vis
    // inside a compound, opened after the value was last sent) shows it at once.
    if (mailbox.msg != undefined) cb(mailbox.msg)
  }


  removeMsgListener(index, cb) {
    if (!isIndex(index)) return
    const mailbox = this.msgs[index]
    if (mailbox == undefined) return

    const i = mailbox.listeners.indexOf(cb)
    if (i != -1) mailbox.listeners.splice(i, 1)
  }


  // Refcount by listener count: SUB on the first listener, UNSUB on the last.
  // (The mailbox itself persists as a value cache and is also created by
  // incoming messages, so its existence can't gate the subscription.)
  subscribe(index, cb) {
    if (!isIndex(index)) return
    const mailbox = this.msgs[index]
    if (mailbox == undefined || mailbox.listeners.length == 0)
      this.sendMsg(MsgType.SUB, index)
    this.addMsgListener(index, cb)
  }


  unsubscribe(index, cb) {
    if (!isIndex(index)) return
    this.removeMsgListener(index, cb)
    const mailbox = this.msgs[index]
    if (mailbox != undefined && mailbox.listeners.length == 0) {
      this.sendMsg(MsgType.UNSUB, index)
      delete this.msgs[index]
    }
  }


  readMsgQueue() {
    const msgs = new Map

    // Read messages
    while (true) {
      const msg = this.readQ.pop(this.block)
      if (!msg) break

      // Everything read before it, and everything cached, is for a number that
      // now names something else (see AudioProcessor.renumber)
      if (msg.type == MsgType.RESET) {
        msgs.clear()
        for (const mailbox of Object.values(this.msgs)) delete mailbox.msg
        continue
      }

      if (msg.type == MsgType.BLOCK) {
        const data = new Float32Array(this.block.buffer, 0, msg.length / 4)
        msg.data   = new Float32Array(data) // Store a copy
      }

      msgs.set(msg.index, msg)
    }

    // Add messages and notify listeners
    for (const [index, msg] of msgs) {
      if (this.msgs[index] == undefined) this.msgs[index] = {listeners: []}
      const mailbox = this.msgs[index]
      mailbox.msg   = msg

      for (let listener of mailbox.listeners)
        listener(msg)
    }

    this.aid = requestAnimationFrame(() => this.readMsgQueue())
  }


  onCommand(cmd, data) {}

  // Indices for ports the worker has just registered -- a strip added, a
  // control dropped on a compound's face.  Nothing else can supply them: an
  // index is handed out where the ports are (see MsgIndexMap), and everything
  // the UI addresses a port by is one.
  onPorts(rows) {}
  onStats(msg) {}
  onBPM(msg) {}
  onWarn(msg) {}
  onHalt(msg) {}
  onEnded() {}
  onRecLost(frames) {}
  onVoiceStats(rows) {}
  // A component's media being paged in, 0..1: decoding twelve hours takes long
  // enough to say so (see MediaResolve, samplePages.openPaged)
  onCaching(id, progress) {}
  onCPU(values) {}
  onCPUIds(ids) {}

  // [{srcId, dstId, port}] the plan reads a block late without being asked to
  onBreaks(rows) {}
  onPos(pos) {}


  onPortMessage(e) {
    const {type, data} = e.data

    switch (type) {
    case 'cmd':
      this.onCommand(data.cmd, data.data)
      break

    case 'stats':
      this.addMsgListener(data, stats => this.onStats(stats))
      break

    // The effective transport tempo, whatever set it
    case 'bpm':
      this.addMsgListener(data, msg => this.onBPM(msg))
      break

    // What each component cost, while profiling is on
    case 'cpu':
      this.addMsgListener(data, msg => this.onCPU(msg.data))
      break

    // Where the transport is, for the timeline: [beat, seconds]
    case 'pos':
      this.addMsgListener(data, msg => this.onPos(msg.data))
      break

    // Which component each slot of those blocks belongs to.  Sent on its own,
    // only when the plan behind them has been rebuilt.
    case 'cpu-ids':
      this.onCPUIds(data)
      break

    // Wires the plan had to come back on: an implicit one-block delay, which
    // a Block Delay in that loop would make deliberate (see audio/BlockDelay)
    case 'breaks':
      this.onBreaks(data)
      break

    case 'note':
      this.midiHandler.sendNote(data)
      break

    // Something the graph wants the user to know, from the audio thread
    case 'warn':
      this.onWarn(data)
      break

    // The audio thread gave up on this block -- a component put a NaN in the
    // bus.  It has already stopped itself; the UI runs the rest of the stop,
    // which is what rebuilds the chain and clears whatever latched.
    case 'halt':
      this.onHalt(data)
      break

    // A stop or a kill has faded out and landed, or a play overtook it
    case 'halted':
      for (const tag of data.tags) {
        this.halts.get(tag)?.(data.done)
        this.halts.delete(tag)
      }
      break

    // Audio the recorder was too slow to take: the ring filled, and these
    // frames are missing from the take
    case 'rec-lost':
      this.onRecLost(data)
      break

    // The transport reached the song's end.  It has already gone silent; the UI
    // runs the rest of the stop, the same one the button does.
    case 'ended':
      this.onEnded()
      break

    // What each component runs and holds, after a shape change
    case 'ports':
      this.onPorts(data)
      break

    case 'voices':
      this.voiceStats = data
      this.onVoiceStats(data)
      break

    case 'comp-dump':
      this.dumps.get(data.tag)?.(data.dump)
      this.dumps.delete(data.tag)
      break

    // A component started or finished recording something it will not be
    // holding all of
    case 'take':
      this.onTake(data)
      break

    // The graph was torn down and rebuilt, so the worker has lost track of what
    // the UI is watching -- AND of every table and sample the UI had fetched
    // for it, which is the half nothing used to answer for
    case 'rebuilt':
      this.resubscribe()
      this.onRebuilt?.()
      break
    }
  }


  // Re-arm every index something is still listening on.  Sent on the queue the
  // rebuilt components read, and only once the rebuild has happened -- doing it
  // alongside the kill would race the two channels.
  resubscribe() {
    for (const [index, mailbox] of Object.entries(this.msgs))
      if (mailbox.listeners.length) this.sendMsg(MsgType.SUB, +index)
  }


  post(type, data) {
    if (!this.initialized) throw new Error('Engine not initialized')
    this.node.port.postMessage({type, data})
  }


  // The audio thread ramps what is heard up from wherever a fade left it: the
  // fade is timed there, on the samples, where a timer on this thread could
  // only guess when the ramp had arrived -- and halted early, mid-ramp, with a
  // click (see AudioProcessor.ramp).
  play() {
    if (this.ctx.state == 'suspended') this.ctx.resume()
    this.post('play')
  }


  // Faded before halting, so the caller can wait for silence before tearing
  // anything else down -- the recording included.  Resolves false where a play
  // overtook it inside its fade, which leaves the transport running.
  async kill() {return this.halt('kill')}
  async stop() {return this.halt('stop')}


  // Held MIDI notes are released after the graph is told to stop, not before:
  // during the fade a MIDI Out is still running and still sending its own offs
  // as gates fall, and those are the ones that belong to the music.  What is
  // left after the stop is what nobody is going to send -- a pause never runs
  // the component again, and a kill rebuilds it with no memory of the note.
  async halt(what) {
    const tag  = ++this.haltTag
    const done = await new Promise(resolve => {
      this.halts.set(tag, resolve)
      this.post(what, tag)
    })

    if (done) this.midiHandler.allNotesOff()
    return done
  }


  // Ask a component for what only it holds -- a Sampler's recorded buffer, say.
  // The state updates are the wrong channel for megabytes of samples, so this
  // is a one-off request over the port, tagged so replies can't cross.
  dump(id) {
    const tag = ++this.dumpTag

    return new Promise(resolve => {
      this.dumps.set(tag, resolve)
      this.post('comp-dump', {id, tag})
    })
  }


  // A component recording a take.  It allocated the window itself so nothing
  // after the button is lost; what goes back is somewhere to flush it to, and
  // how much of it this side has already written (see samplePages.openTake).
  //
  // The audio the take appends to is what the component was handed in the first
  // place, so it is written from here rather than read back out of the worker.
  async onTake({id, msg}) {
    try {
      if (msg.open)
        this.previewEdit(id, [['set', ['data', '_take'],
          await openTake(id, msg.open, {rate: this.ctx.sampleRate,
            channels: msg.open.chans, samples: sentSamples(id)})]])

      if (msg.done != undefined) endTake(id)

    } catch (e) {
      this.onWarn(`Could not record: ${e.message}`)
    }
  }


  setBPM(bpm)                 {this.post('bpm', bpm)}
  setOutput(headroom, softClip) {this.post('output', {headroom, softClip})}
  // {length, timed, loop, loopStart, loopEnd}, all in the song's own unit
  setSong(song)               {this.post('song', song)}
  // Song position, in that same unit
  seek(pos)                   {this.post('seek', pos)}
  previewNote(id, note)       {this.post('comp-note', {id, note})}
  previewEdit(id, patch, port) {this.post('comp-edit', {id, patch: plain(patch), port})}
  mapMIDI(state, cb)          {return this.midiHandler.map(state, cb)}
  learnMIDI(cb, onBound)      {return this.midiHandler.learn(cb, onBound)}
  cancelLearnMIDI()           {this.midiHandler.cancelLearn()}
  mapPad(state, cb)           {return this.padHandler.map(state, cb)}
  learnPad(cb, onBound)       {return this.padHandler.learn(cb, onBound)}
  cancelLearnPad()            {this.padHandler.cancelLearn()}
  sendCommand(cmd, data) {this.post('cmd', {cmd, data: withoutLayout(cmd, data)})}


  // A port with no index is a port the audio thread never registered -- a
  // control on a linked compound's face, one whose component has gone, a mod
  // depth on an input that carries no value (see AudioComponent._mapInputParams).
  // There is nothing at the other end to tell, and the queue would write the
  // index as a 0 and have the worker warn about it, so the message stops here.
  sendMsg(type, index, value) {
    if (!isIndex(index)) return false
    return this.writeQ.push(type, index, value)
  }


  // A control's value, live.  One that moves continuously ramps to it rather
  // than stepping (see engine/portRamp.js); `ramp` false is a step -- a stepped
  // or discrete control, which must not pass through the values between.
  sendValue(index, value, ramp) {
    if (!isIndex(index)) return false

    const now = performance.now()
    const gap = now - (this.sentAt.get(index) ?? -Infinity)
    this.sentAt.set(index, now)

    const ms = !ramp ? 0 : gap < GAP ? gap : RAMP
    return this.writeQ.push(MsgType.VALUE, index, value, 0, ms)
  }
}