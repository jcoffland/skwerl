import AudioProcessorURL from './AudioProcessor.js?worker&url'
import MsgQueue          from './MsgQueue.js'
import MsgType           from './MsgType.js'
import RingBuffer        from './RingBuffer.js'
import AudioComponent    from './AudioComponent.js'
import ComponentRegistry from './ComponentRegistry.js'


class AudioEngine {
  constructor() {
    this.ctx         = null
    this.node        = null
    this.initialized = false
    this.msgs        = {}
    this.components  = []
    this.midiMap     = new Map

    // Load component types
    for (const type of Object.keys(ComponentRegistry))
      this.components.push(AudioComponent.getConfig(type))
  }


  async init() {
    if (this.initialized) return

    // Allocate buffers/queues
    const readBuf  = RingBuffer.allocate(1 << 24)
    const writeBuf = RingBuffer.allocate(1 << 16)
    this.readQ     = new MsgQueue(new RingBuffer(readBuf),  true)
    this.writeQ    = new MsgQueue(new RingBuffer(writeBuf), false)

    // Create audio context
    this.ctx = new AudioContext()
    await this.ctx.audioWorklet.addModule(AudioProcessorURL)

    const opts = {
      numberOfInputs:     1,
      numberOfOutputs:    1,
      outputChannelCount: [2],
      processorOptions:   {readBuf: writeBuf, writeBuf: readBuf}
    }

    this.node = new AudioWorkletNode(this.ctx, 'audio-processor', opts)
    this.node.connect(this.ctx.destination)
    this.node.port.onmessage = e => this.onPortMessage(e)

    // Get mic access and connect
    const micStream = await navigator.mediaDevices.getUserMedia({audio: true})
    const micSource = this.ctx.createMediaStreamSource(micStream)
    console.log('mic', micStream, micSource)
    micSource.connect(this.node)

    this.block = new Uint8Array(1 << 20)
    this.readMsgQueue()

    this.initialized = true
  }


  addMsgListener(index, cb) {
    if (this.msgs[index] == undefined) this.msgs[index] = {listeners: []}
    const mailbox = this.msgs[index]

    mailbox.listeners.push(cb)
    if (mailbox.data != undefined) cb(mailbox.data, index)
  }


  removeMsgListener(index, cb) {
    const mailbox = this.msgs[index]
    if (mailbox == undefined) return

    const i = mailbox.listeners.indexOf(cb)
    if (i != -1) mailbox.listeners.splice(i, 1)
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
        listener(msg, index)
    }

    this.aid = requestAnimationFrame(() => this.readMsgQueue())
  }


  onCommand(cmd, data) {}
  onStats(msg) {}


  onPortMessage(e) {
    const {type, data} = e.data

    switch (type) {
    case 'cmd':
      this.onCommand(data.cmd, data.data)
      break

    case 'stats':
      this.addMsgListener(data, stats => this.onStats(stats))
      break
    }
  }


  post(type, data) {
    if (!this.initialized) throw new Error('Engine not initialized')
    this.node.port.postMessage({type, data})
  }


  play() {
    if (this.ctx.state == 'suspended') this.ctx.resume()
    this.post('play')
  }


  addMIDIListener(ctrl, listener) {
    const listeners = this.midiMap.get(ctrl) || []
    listeners.push(listener)
    this.midiMap.set(ctrl, listeners)
  }


  removeMIDIListener(ctrl, listener) {
    const listeners = this.midiMap.get(ctrl) || []
    this.midiMap.set(ctrl, listeners.filter(l => l !== listener))
  }


  sendMIDI(data) {
    const [status, ctrl, value] = data
    const type    = status & 0xf0
    const channel = status & 0x0f

    if (type == 0xb0) {
      this.lastMIDICtrl = ctrl

      const listeners = this.midiMap.get(ctrl)
      for (let listener of (listeners || []))
        listener(ctrl, value / 127)
    }

    this.post('midi', data)
  }


  stop()                      {this.post('stop')}
  sendCommand(cmd, data)      {this.post('cmd', {cmd, data})}
  sendMsg(type, index, value) {this.writeQ.push(type, index, value)}
}


export default AudioEngine
