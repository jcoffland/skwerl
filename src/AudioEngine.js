import ParameterQueue    from './ParameterQueue.js'
import RingBuffer        from './RingBuffer.js'
import AudioProcessorURL from './AudioProcessor.js?worker&url'


class AudioEngine {
  constructor() {
    this.ctx         = null
    this.node        = null
    this.initialized = false
  }


  async init() {
    if (this.initialized) return

    const paramBuf = RingBuffer.allocate(1024, Uint8Array)
    this.paramQ    = new ParameterQueue(new RingBuffer(paramBuf, Uint8Array))

    this.ctx = new AudioContext()
    await this.ctx.audioWorklet.addModule(AudioProcessorURL)

    const opts = {
      numberOfInputs:     1,
      numberOfOutputs:    1,
      outputChannelCount: [2],
      processorOptions:   {paramBuf}
    }

    this.node = new AudioWorkletNode(this.ctx, 'audio-processor', opts)
    this.node.connect(this.ctx.destination)
    this.node.port.onmessage = event => this.onmessage(event)

    this.initialized = true
  }


  onmessage(data) {}


  post(type, data) {
    if (!this.initialized) throw new Error('Engine not initialized')
    this.node.port.postMessage({type, data})
  }


  load(data) {this.post('init', data)}


  play() {
    if (this.ctx.state == 'suspended') this.ctx.resume()
    this.post('play')
  }


  kill()                  {this.post('kill')}
  sendMIDI(data)          {this.post('midi',  data)}
  sendValue(index, value) {this.paramQ.push(index, value)}
  getValue(path)          {this.post('get',   path)}
}


export default AudioEngine
