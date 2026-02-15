import AudioGraph     from './AudioGraph.js'
import ParameterMap   from './ParameterMap.js'
import ParameterQueue from './ParameterQueue.js'
import BlockQueue     from './BlockQueue.js'
import RingBuffer     from './RingBuffer.js'


class AudioProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super(options)

    const {paramBuf, stateBuf} = options.processorOptions

    this.playing = false
    this.paramQ  = new ParameterQueue(new RingBuffer(paramBuf))
    this.stateQ  = new BlockQueue(new RingBuffer(stateBuf))

    this.ctx = {
      rate: 0, update: (...args) => this._update(...args)
    }

    this.pmap  = new ParameterMap
    this.graph = new AudioGraph(this.pmap)
    this.graph.addListener((cmd, data) => this.port.postMessage({cmd, data}))

    this.port.onmessage = event => {
      const {type, data} = event.data

      switch (type) {
      case 'play':  return this.playing = true
      case 'stop':  return this.playing = false
      case 'midi':  return this.graph.handleMIDI(data)
      case 'cmd':
        if (data.cmd == 'reset' || data.cmd == 'load') this.pmap.reset()
        return this.graph.command(data.cmd, data.data)
      }
    }
  }


  _update(index, block, length) {this.stateQ.push(index, block, length)}


  process(inputs, outputs) {
    // Read parameter changes
    while (this.pmap != undefined && !this.paramQ.empty()) {
      const {index, value} = this.paramQ.pop()
      const ref = this.pmap.get(index)

      switch (ref.kind) {
      case 'control': ref.value = value; break
      case 'enum':    ref.value = ref.choices[value]; break
      }
    }

    // Play audio
    if (this.playing) {
      this.ctx.rate = sampleRate
      this.graph.process(inputs, outputs, this.ctx)

    } else
      for (let output of outputs[0])
        output.fill(0)

    return true
  }
}


registerProcessor('audio-processor', AudioProcessor)
