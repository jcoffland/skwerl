import AudioProcessorURL from './AudioProcessor.js?worker&url'
import MsgQueue          from './MsgQueue.js'
import MsgType           from './MsgType.js'
import RingBuffer        from './RingBuffer.js'
import AudioComponent    from './AudioComponent.js'
import ComponentRegistry from './ComponentRegistry.js'
import MIDIHandler       from './MIDIHandler.js'
import AudioHandler      from './AudioHandler.js'
import {newCompound}     from './Compound.js'
import FFT               from '../algo/FFT.js'


export default class AudioEngine {
  constructor() {
    this.ctx          = null
    this.node         = null
    this.initialized  = false
    this.msgs         = {}
    this.components   = []
    this.midiHandler  = new MIDIHandler
    this.audioHandler = new AudioHandler

    // Load component types
    for (const type of Object.keys(ComponentRegistry))
      this.components.push(AudioComponent.getConfig(type))

    this.components.push(newCompound())   // palette entry for a blank compound
  }


  async init() {
    if (this.initialized) return

    // Allocate buffers/queues
    const readBuf  = RingBuffer.allocate(1 << 24)
    const writeBuf = RingBuffer.allocate(1 << 16)
    this.readQ     = new MsgQueue(new RingBuffer(readBuf),  true)
    this.writeQ    = new MsgQueue(new RingBuffer(writeBuf), false)

    // Load WASM
    const fftWASM  = await FFT.load()

    // Create audio context
    this.ctx = new AudioContext()
    await this.ctx.audioWorklet.addModule(AudioProcessorURL)

    const opts = {
      numberOfInputs:     1,
      numberOfOutputs:    1,
      outputChannelCount: [2],
      processorOptions:   {readBuf: writeBuf, writeBuf: readBuf, fftWASM}
    }

    this.node = new AudioWorkletNode(this.ctx, 'audio-processor', opts)
    this.node.connect(this.ctx.destination)
    this.node.port.onmessage = e => this.onPortMessage(e)

    // Get audio access and connect
    await this.audioHandler.init()
    await this.connectAudioInput()

    // Get MIDI access
    await this.midiHandler.init()
    this.midiHandler.on('note', data => this.post('note', data))

    // Start message queue
    this.block = new Uint8Array(1 << 20)
    this.readMsgQueue()

    this.initialized = true
  }


  async connectAudioInput(id) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId:         id,
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl:  false,
        }
      })

      const source = this.ctx.createMediaStreamSource(stream)
      source.connect(this.node)
    } catch (e) {console.log('Could not access audio input', e)}
  }


  async connectAudioOutput(id = 'default') {await this.ctx.setSinkId(id)}
  async connectMIDIInput(dev)  {this.midiHandler.setInput(dev)}
  async connectMIDIOutput(dev) {this.midiHandler.setOutput(dev)}


  async setDevices(settings) {
    await this.connectAudioInput(settings.audio.input)
    await this.connectAudioOutput(settings.audio.output)
    this.connectMIDIInput(settings.midi.input)
    this.connectMIDIOutput(settings.midi.output)
  }


  addMsgListener(index, cb) {
    if (this.msgs[index] == undefined) this.msgs[index] = {listeners: []}
    const mailbox = this.msgs[index]

    mailbox.listeners.push(cb)
    // Replay the last cached message so a late-mounting listener (e.g. a vis
    // inside a compound, opened after the value was last sent) shows it at once.
    if (mailbox.msg != undefined) cb(mailbox.msg)
  }


  removeMsgListener(index, cb) {
    const mailbox = this.msgs[index]
    if (mailbox == undefined) return

    const i = mailbox.listeners.indexOf(cb)
    if (i != -1) mailbox.listeners.splice(i, 1)
  }


  // Refcount by listener count: SUB on the first listener, UNSUB on the last.
  // (The mailbox itself persists as a value cache and is also created by
  // incoming messages, so its existence can't gate the subscription.)
  subscribe(index, cb) {
    const mailbox = this.msgs[index]
    if (mailbox == undefined || mailbox.listeners.length == 0)
      this.sendMsg(MsgType.SUB, index)
    this.addMsgListener(index, cb)
  }


  unsubscribe(index, cb) {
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
  onStats(msg) {}
  onBPM(msg) {}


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

    case 'note':
      this.midiHandler.sendNote(data)
      break

    // The graph was torn down and rebuilt, so the worker has lost track of what
    // the UI is watching
    case 'rebuilt':
      this.resubscribe()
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


  play() {
    if (this.ctx.state == 'suspended') this.ctx.resume()
    this.post('play')
  }


  kill()                      {this.post('kill')}
  setBPM(bpm)                 {this.post('bpm', bpm)}
  previewNote(id, note)       {this.post('comp-note', {id, note})}
  previewEdit(id, patch, port) {this.post('comp-edit', {id, patch, port})}
  mapMIDI(state, cb)          {return this.midiHandler.map(state, cb)}
  learnMIDI(cb, onBound)      {return this.midiHandler.learn(cb, onBound)}
  cancelLearnMIDI()           {this.midiHandler.cancelLearn()}
  stop()                      {this.post('stop')}
  sendCommand(cmd, data)      {this.post('cmd', {cmd, data})}
  sendMsg(type, index, value) {this.writeQ.push(type, index, value)}
}