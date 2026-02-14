export default class AudioSink {
  constructor(config) {
    config.sink   = true
    config.width  = 1
    config.height = 1
    config.inputs = {audio: {kind: 'audio', mix: true}}
  }


  process(inputs, outputs, ctx) {}
}
