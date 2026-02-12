class AudioSink {
  constructor() {
    this.inputs  = {audio: {kind: 'audio', mix: true}}
    this.outputs = {}
  }


  process(inputs, outputs, ctx) {}
}


export default AudioSink