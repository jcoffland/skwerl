import AudioProcessorURL from './AudioProcessor.js?worker&url'
import ParameterQueue    from './ParameterQueue.js'
import BlockQueue        from './BlockQueue.js'
import RingBuffer        from './RingBuffer.js'
import AudioComponent    from './AudioComponent.js'
import ComponentRegistry from './ComponentRegistry.js'


class AudioEngine {
  constructor() {
    this.ctx         = null
    this.node        = null
    this.initialized = false
    this.state       = {}
    this.components  = []
    this.midiMap     = new Map

    // Load component types
    for (const type of Object.keys(ComponentRegistry))
      this.components.push(AudioComponent.getConfig(type))
  }


  async init() {
    if (this.initialized) return

    // Allocate buffers/queues
    const stateBuf = RingBuffer.allocate(1 << 24)
    const paramBuf = RingBuffer.allocate(1024)
    this.stateQ    = new BlockQueue(new RingBuffer(stateBuf))
    this.paramQ    = new ParameterQueue(new RingBuffer(paramBuf))

    // Create audio context
    this.ctx = new AudioContext()
    await this.ctx.audioWorklet.addModule(AudioProcessorURL)

    const opts = {
      numberOfInputs:     1,
      numberOfOutputs:    1,
      outputChannelCount: [2],
      processorOptions:   {paramBuf, stateBuf}
    }

    this.node = new AudioWorkletNode(this.ctx, 'audio-processor', opts)
    this.node.connect(this.ctx.destination)
    this.node.port.onmessage = e => this.onCommand(e.data.cmd, e.data.data)

    // Get mic access and connect
    const micStream = await navigator.mediaDevices.getUserMedia({audio: true})
    const micSource = this.ctx.createMediaStreamSource(micStream)
    micSource.connect(this.node)

    this.block = new Uint8Array(1 << 20)
    this.readState()

    this.initialized = true
  }


  addStateListener(index, cb) {
    if (this.state[index] == undefined) this.state[index] = {listeners: []}
    const state = this.state[index]

    state.listeners.push(cb)
    if (state.data != undefined) cb(index, state.data)
  }


  removeStateListener(index, cb) {
    const state = this.state[index]
    if (state == undefined) return

    const i = state.listeners.indexOf(cb)
    if (i != -1) state.listeners.splice(i, 1)
  }


  readState() {
    const stateMsgs = new Map

    while (true) {
      const {index, length} = this.stateQ.pop(this.block)
      if (index == undefined) break
      const data = new Float32Array(this.block.buffer, 0, length / 4)
      stateMsgs.set(index, new Float32Array(data)) // Store a copy
    }

    for (const [index, data] of stateMsgs) {
      if (this.state[index] == undefined) this.state[index] = {listeners: []}
      const state = this.state[index]
      state.data = data

      for (let listener of state.listeners)
        listener(index, data)
    }

    this.aid = requestAnimationFrame(() => this.readState())
  }


  onCommand(cmd, data) {}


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


  stop()                  {this.post('stop')}
  sendValue(index, value) {this.paramQ.push(index, value)}
  sendCommand(cmd, data)  {this.post('cmd', {cmd, data})}
}


export default AudioEngine
