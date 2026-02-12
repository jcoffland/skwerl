import AudioGraph     from './AudioGraph.js'
import ParameterMap   from './ParameterMap.js'
import ParameterQueue from './ParameterQueue.js'
import RingBuffer     from './RingBuffer.js'


class AudioProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super(options)

    const {paramBuf} = options.processorOptions

    this.playing  = false
    this.pmap     = new ParameterMap
    this.paramQ   = new ParameterQueue(new RingBuffer(paramBuf, Uint8Array))

    this.port.onmessage = event => {
      const {type, data} = event.data

      switch (type) {
      case 'init':  return this.init(data)
      case 'play':  return this.playing = true
      case 'kill':  return this.playing = false
      case 'midi':  return this.graph.handleMIDI(data)
      case 'get':   return this.getValue(data)
      }
    }
  }


  post(type, data) {this.port.postMessage({type, data})}


  init(data) {
    this.graph = new AudioGraph(data, this.pmap)
    this.post('graph', data)
  }


  getValue(path) {
    const value = this.graph.getValue(path)
    this.post('response', {path, value})
  }


  process(inputs, outputs) {
    while (!this.paramQ.empty()) {
      const {index, value} = this.paramQ.pop()
      const ref = this.pmap.get(index)

      switch (ref.kind) {
      case 'control': ref.value = value; break
      case 'enum':    ref.value = ref.choices[value]; break
      }
    }

    if (this.playing) {
      let ctx = {rate: sampleRate}
      this.graph.process(inputs, outputs, ctx)

    } else
      for (let output of outputs[0])
        output.fill(0)

    return true
  }
}


registerProcessor('audio-processor', AudioProcessor)
