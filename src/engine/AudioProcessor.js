import AudioGraph     from './AudioGraph.js'
import MsgIndexMap    from './MsgIndexMap.js'
import MsgQueue       from './MsgQueue.js'
import MsgType        from './MsgType.js'
import RingBuffer     from './RingBuffer.js'


class AudioProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super(options)

    const {readBuf, writeBuf, voices = 4, channels = 2} =
      options.processorOptions

    this.ctx = {
      debug: true,
      voices,
      channels,
      rate: sampleRate,
      tempo: new Float32Array(_BLOCK_),
      phase: new Float32Array(_BLOCK_),
      update: (...args) => this.onStateUpdate(...args)
    }

    this.playing = false
    this.readQ   = new MsgQueue(new RingBuffer(readBuf),  true)
    this.writeQ  = new MsgQueue(new RingBuffer(writeBuf), false)

    this.msgIdx  = new MsgIndexMap
    this.graph   = new AudioGraph(this.msgIdx, this.ctx)
    this.graph.addListener((cmd, data) => this.onGraphCommand(cmd, data))

    this.port.onmessage = e => this.onPortMessage(e)

    // Timing
    this.timings  = 0
    this.totalMs  = 0
    this.statsIdx = this.msgIdx.add('sys:stats')
    this.postPortMessage('stats', this.statsIdx)
  }


  postPortMessage(type, data) {this.port.postMessage({type, data})}
  onGraphCommand(cmd, data) {this.postPortMessage('cmd', {cmd, data})}


  onStateUpdate(index, block, length) {
    this.writeQ.push(MsgType.BLOCK, index, block, length)
  }


  onPortMessage(e) {
    const {type, data} = e.data

    switch (type) {
    case 'play': return this.playing = true
    case 'stop': return this.playing = false
    case 'midi': return this.graph.handleMIDI(data, this.ctx)
    case 'cmd':
      if (data.cmd == 'reset' || data.cmd == 'load') this.msgIdx.reset()
      return this.graph.command(data.cmd, data.data)
    }
  }


  process(inputs, outputs) {
    const start = Date.now()

    // Read messages
    while (this.msgIdx != undefined) {
      const msg = this.readQ.pop()
      if (!msg) break

      const cb = this.msgIdx.get(msg.index)
      if (typeof cb == 'function') cb(msg)
    }

    // Play audio
    if (this.playing) {
      this.ctx.frame  = currentFrame
      this.ctx.time   = currentTime
      this.ctx.inputs = inputs
      this.graph.process(inputs, outputs, this.ctx)

    } else
      for (let output of outputs[0])
        output.fill(0)

    const end = Date.now()
    this.totalMs += end - start
    if (++this.timings == 256) {
      const avgMs  = this.totalMs / 256
      const usage  = avgMs * sampleRate / _BLOCK_ / 1000
      this.timings = 0
      this.totalMs = 0
      this.writeQ.push(MsgType.VALUE, this.statsIdx, usage)
    }

    return true
  }
}


registerProcessor('audio-processor', AudioProcessor)
