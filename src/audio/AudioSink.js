export default class AudioSink {
  static get config() {
    return {
      sink:   true,
      width:  1,
      height: 1,
      inputs: {audio: {type: 'audio'}}
    }
  }


  process(inputs, outputs, ctx) {}
}
