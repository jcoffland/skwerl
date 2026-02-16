export default class AudioSink {
  get config() {
    return {
      sink:   true,
      width:  1,
      height: 1,
      inputs: {audio: {kind: 'audio', mix: true}}
    }
  }


  process(inputs, outputs, ctx) {}
}
